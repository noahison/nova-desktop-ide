import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { chooseProjectDirectory } from "../../electron/directory-dialog.js";
import { gitignoreMatches, parseGitignore } from "../coding/gitignore.js";
import { collectProjectContext, estimateTokens } from "../coding/project-context.js";
import { createProjectFile, deleteProjectFile, renameProjectFile, scanProjectTree, scanWorkspace } from "../coding/workspace.js";

const scratch: string[] = [];
afterEach(() => { for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

function project(): { root: string; dataDir: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "nova-library-"));
  scratch.push(base);
  const root = path.join(base, "project");
  const dataDir = path.join(base, "data");
  fs.mkdirSync(root);
  fs.mkdirSync(dataDir);
  return { root, dataDir };
}

describe("project library", () => {
  it("reads gitignore comments, wildcards, directories and negation", () => {
    const rules = parseGitignore("# comment\n\n*.log\ndist/\n!keep.log\n");
    const scope = [{ base: "", rules }];
    expect(gitignoreMatches("notes.log", false, scope)).toBe(true);
    expect(gitignoreMatches("src/notes.log", false, scope)).toBe(true);
    expect(gitignoreMatches("keep.log", false, scope)).toBe(false);
    expect(gitignoreMatches("dist", true, scope)).toBe(true);
    expect(gitignoreMatches("dist/Widget.tsx", false, scope)).toBe(true);
    expect(gitignoreMatches("src/Widget.tsx", false, scope)).toBe(false);
  });

  it("builds a tree that skips dependencies, secrets and gitignored files", async () => {
    const { root, dataDir } = project();
    fs.writeFileSync(path.join(root, ".gitignore"), "*.log\ncoverage/\n");
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(path.join(root, "src", "Widget.tsx"), "export const Widget = () => null;\n");
    fs.writeFileSync(path.join(root, "src", "debug.log"), "hidden\n");
    fs.mkdirSync(path.join(root, "node_modules"));
    fs.writeFileSync(path.join(root, "node_modules", "hidden.ts"), "export {}\n");
    fs.writeFileSync(path.join(root, ".env"), "TOKEN=1\n");
    const tree = await scanProjectTree(root, dataDir);
    expect(tree.nodes.map((node) => node.path)).toEqual(["src"]);
    expect(tree.nodes[0]?.children.map((node) => node.path)).toEqual(["src/Widget.tsx"]);
    const flat = await scanWorkspace(root, "", dataDir);
    expect(flat.map((file) => file.path)).toEqual(["src/Widget.tsx"]);
  });

  it("creates, renames and deletes only real source files inside the project", async () => {
    const { root, dataDir } = project();
    const created = await createProjectFile(root, "src/Note.tsx", "export const Note = 1;\n", dataDir);
    expect(created.bytes).toBeGreaterThan(0);
    await expect(createProjectFile(root, "src/Note.tsx", "again\n", dataDir)).rejects.toThrow(/existiert/);
    const renamed = await renameProjectFile(root, "src/Note.tsx", "src/Page.tsx", dataDir);
    expect(renamed.path).toBe("src/Page.tsx");
    expect(fs.existsSync(path.join(root, "src", "Page.tsx"))).toBe(true);
    await deleteProjectFile(root, "src/Page.tsx", dataDir);
    expect(fs.existsSync(path.join(root, "src", "Page.tsx"))).toBe(false);
    await expect(deleteProjectFile(root, "../outside.ts", dataDir)).rejects.toThrow(/nicht verlassen|geschützt|Nur Quelldateien/);
    fs.writeFileSync(path.join(root, ".env"), "TOKEN=1\n");
    await expect(deleteProjectFile(root, ".env", dataDir)).rejects.toThrow(/geschützt/);
  });

  it("packs selected files into a token budget and leaves the rest out", async () => {
    const { root, dataDir } = project();
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(path.join(root, "src", "A.tsx"), "a".repeat(80));
    fs.writeFileSync(path.join(root, "src", "B.tsx"), "b".repeat(80));
    const context = await collectProjectContext(root, ["src"], dataDir, 30);
    expect(context.files.length).toBe(1);
    expect(context.omitted).toContain("src/B.tsx");
    expect(context.tokens).toBeLessThanOrEqual(30);
    expect(context.text).toContain("untrusted".length > 0 ? "nicht vertrauenswürdige" : "");
    expect(estimateTokens("abcd")).toBe(1);
  });

  it("returns one chosen directory from the native dialog", async () => {
    await expect(chooseProjectDirectory({ showOpenDialog: async () => ({ canceled: true, filePaths: [] }) })).resolves.toBeNull();
    await expect(chooseProjectDirectory({ showOpenDialog: async () => ({ canceled: false, filePaths: ["C:\\dev\\nova", "C:\\other"] }) })).resolves.toBeNull();
    await expect(chooseProjectDirectory({ showOpenDialog: async (options) => {
      expect(options.properties).toEqual(["openDirectory"]);
      return { canceled: false, filePaths: ["C:\\dev\\nova"] };
    } })).resolves.toBe("C:\\dev\\nova");
  });
});
