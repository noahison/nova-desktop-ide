import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../..", import.meta.url));

function sourceFiles(dir: string): string[] {
  const absolute = path.join(root, dir);
  if (!fs.existsSync(absolute)) return [];
  return fs.readdirSync(absolute, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !file.includes(`${path.sep}__tests__${path.sep}`) && !file.includes(`${path.sep}node_modules${path.sep}`));
}

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

function countAny(file: string): number {
  let count = 0;
  const visit = (node: ts.Node) => { if (node.kind === ts.SyntaxKind.AnyKeyword) count += 1; ts.forEachChild(node, visit); };
  visit(parse(file));
  return count;
}

function imports(file: string): string[] {
  return parse(file).statements
    .filter((statement): statement is ts.ImportDeclaration | ts.ExportDeclaration => ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))
    .map((statement) => statement.moduleSpecifier)
    .filter((specifier): specifier is ts.StringLiteral => specifier !== undefined && ts.isStringLiteral(specifier))
    .map((specifier) => specifier.text);
}

const relative = (file: string) => path.relative(root, file).split(path.sep).join("/");

/** Layers that make up the NOVA desktop product. They must stay free of `any`. */
const NOVA_LAYERS = [
  ...sourceFiles("src/core"),
  ...sourceFiles("src/infrastructure"),
  ...sourceFiles("src/desktop"),
  ...fs.readdirSync(path.join(root, "src")).filter((name) => /^desktop-.*\.ts$/.test(name) || name === "local-provider.ts").map((name) => path.join(root, "src", name)),
  ...sourceFiles("electron"),
  ...sourceFiles("nova-frontend/src"),
];

/**
 * `any` left in the legacy autonomous runtime (mostly untyped SQLite rows in
 * `state/database.ts`). This is a ratchet: lower it when you remove `any`,
 * never raise it.
 */
const LEGACY_ANY_BUDGET = 140;

describe("architecture fitness", () => {
  it("keeps every NOVA layer free of any", () => {
    const offenders = NOVA_LAYERS.map((file) => [relative(file), countAny(file)] as const).filter(([, count]) => count > 0);
    expect(offenders).toEqual([]);
  });

  it("does not let any spread in the legacy runtime", () => {
    const nova = new Set(NOVA_LAYERS);
    const legacy = sourceFiles("src").filter((file) => !nova.has(file)).reduce((sum, file) => sum + countAny(file), 0);
    expect(legacy).toBeLessThanOrEqual(LEGACY_ANY_BUDGET);
  });

  it("keeps src/core pure: no I/O, frameworks or outer layers", () => {
    const forbidden = /^(node:(fs|http|https|net|child_process|os)|fs|http|better-sqlite3|electron|openai|react)$/;
    for (const file of sourceFiles("src/core")) {
      for (const specifier of imports(file)) {
        expect(forbidden.test(specifier), `${relative(file)} imports ${specifier}`).toBe(false);
        if (specifier.startsWith(".")) expect(specifier.startsWith("./"), `${relative(file)} reaches outside core via ${specifier}`).toBe(true);
      }
    }
  });

  it("keeps adapters independent of the HTTP application layer", () => {
    for (const file of sourceFiles("src/infrastructure")) {
      for (const specifier of imports(file)) {
        expect(/(^|\/)desktop(\/|-server)/.test(specifier), `${relative(file)} imports ${specifier}`).toBe(false);
      }
    }
  });

  it("separates the Electron main process from backend code", () => {
    for (const file of sourceFiles("electron")) {
      for (const specifier of imports(file)) {
        expect(specifier.includes("/src/") || specifier.startsWith("../"), `${relative(file)} imports ${specifier}`).toBe(false);
      }
    }
  });

  it("keeps the renderer away from backend modules", () => {
    for (const file of sourceFiles("nova-frontend/src")) {
      for (const specifier of imports(file)) {
        expect(/^(\.\.\/)+(src|electron)\//.test(specifier) || /^node:/.test(specifier), `${relative(file)} imports ${specifier}`).toBe(false);
      }
    }
  });
});
