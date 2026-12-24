import fs from "node:fs/promises";
import path from "node:path";
import { gitignoreMatches, parseGitignore, type IgnoreScope } from "./gitignore.js";
import { executeLocalFilesystemTool, MAX_WORKSPACE_FILE_BYTES } from "../local-filesystem.js";

export const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "desktop-dist", "release", "coverage", ".automaton", "build", ".ssh", ".gnupg"]);
/** Text project files the explorer and coding agent may list, read, and write. */
export const CODE_EXT = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".md", ".css", ".html", ".yml", ".yaml",
  ".ino", ".cpp", ".cxx", ".cc", ".c", ".h", ".hpp", ".hh", ".hxx",
  ".py", ".pyi", ".pyw", ".rs", ".go", ".java", ".kt", ".kts", ".swift", ".cs", ".rb", ".php",
  ".toml", ".ini", ".cfg", ".txt", ".xml", ".svg", ".sh", ".bash", ".zsh",
  ".vue", ".svelte", ".scss", ".less", ".sql", ".cmake", ".gradle", ".properties",
]);
const BARE_SOURCE_NAMES = new Set(["makefile", "dockerfile", "license", "readme", "gemfile", "rakefile", "procfile", "cmakelists.txt"]);
export const LOCKFILES = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "npm-shrinkwrap.json"]);
export const SECRET_NAME = /^(?:\.env(?:\..*)?|wallet\.json|credentials\.json|id_rsa|id_ed25519|.*\.(?:pem|key|p12))$/i;
const MAX_FILES = 300;
const MAX_DEPTH = 6;

export function isAllowedSourceName(name: string): boolean {
  const lower = name.toLowerCase();
  if (BARE_SOURCE_NAMES.has(lower) || lower === "cmakelists.txt") return true;
  const extension = lower.includes(".") ? lower.slice(lower.lastIndexOf(".")) : "";
  return CODE_EXT.has(extension);
}

function compareNames(left: string, right: string): number {
  return left.localeCompare(right, undefined, { sensitivity: "accent" });
}

export class CodingWorkspaceError extends Error {
  constructor(message: string, readonly code: "invalid" | "denied" | "missing" | "failed" = "failed") {
    super(message);
    this.name = "CodingWorkspaceError";
  }
}

export interface ScanEntry {
  path: string;
  bytes: number;
}

export interface ProjectNode {
  name: string;
  path: string;
  kind: "file" | "dir";
  bytes: number;
  children: ProjectNode[];
}

export async function openWorkspace(requested: string, protectedDir?: string): Promise<string> {
  if (typeof requested !== "string" || !requested.trim() || requested.length > 1024 || requested.includes("\0")) {
    throw new CodingWorkspaceError("Ungültiger Arbeitsordner.", "invalid");
  }
  if (!path.isAbsolute(requested)) throw new CodingWorkspaceError("Der Arbeitsordner muss ein absoluter Pfad sein.", "invalid");
  const resolved = path.resolve(requested);
  if (resolved === path.parse(resolved).root) throw new CodingWorkspaceError("Das Dateisystem-Wurzelverzeichnis ist nicht erlaubt.", "denied");
  let listed;
  try { listed = await fs.lstat(resolved); }
  catch { throw new CodingWorkspaceError("Der Arbeitsordner ist nicht erreichbar.", "missing"); }
  if (listed.isSymbolicLink() || !listed.isDirectory()) throw new CodingWorkspaceError("Der Arbeitsordner muss ein echtes Verzeichnis sein.", "denied");
  let real: string;
  try { real = await fs.realpath(resolved); }
  catch { throw new CodingWorkspaceError("Der Arbeitsordner konnte nicht aufgelöst werden.", "failed"); }
  const realStat = await fs.lstat(real);
  if (realStat.isSymbolicLink() || !realStat.isDirectory()) throw new CodingWorkspaceError("Der Arbeitsordner muss ein echtes Verzeichnis sein.", "denied");
  if (protectedDir) assertSeparated(real, protectedDir);
  return real;
}

export async function scanWorkspace(root: string, query = "", protectedDir?: string): Promise<ScanEntry[]> {
  if (query.length > 80 || /[\0\r\n]/.test(query)) throw new CodingWorkspaceError("Ungültige Suche.", "invalid");
  const realRoot = await openWorkspace(root, protectedDir);
  const needle = query.trim().toLowerCase();
  const found: ScanEntry[] = [];
  const scopes: IgnoreScope[] = [];
  await walk(realRoot, realRoot, 0, needle, found, scopes);
  found.sort((a, b) => compareNames(a.path, b.path));
  return found;
}

export async function listCodeDirectory(root: string, relative = "", protectedDir?: string): Promise<string[]> {
  const realRoot = await openWorkspace(root, protectedDir);
  const safe = relative.trim() ? assertDirectoryPath(relative) : "";
  const target = safe ? path.join(realRoot, ...safe.split("/")) : realRoot;
  if (!(await staysInside(realRoot, target))) throw new CodingWorkspaceError("Pfad darf den Arbeitsordner nicht verlassen.", "denied");
  let listed;
  try { listed = await fs.lstat(target); }
  catch { throw new CodingWorkspaceError("Ordner nicht gefunden.", "missing"); }
  if (listed.isSymbolicLink() || !listed.isDirectory()) throw new CodingWorkspaceError("Pfad ist kein Ordner.", "invalid");
  const names: string[] = [];
  const listing = await fs.opendir(target);
  try {
    for await (const entry of listing) {
      if (entry.isSymbolicLink()) continue;
      if (SKIP_DIRS.has(entry.name) || SECRET_NAME.test(entry.name) || LOCKFILES.has(entry.name)) continue;
      if (entry.isDirectory()) names.push(`${entry.name}/`);
      else if (entry.isFile() && isAllowedSourceName(entry.name)) names.push(entry.name);
    }
  } finally {
    await listing.close().catch(() => undefined);
  }
  names.sort(compareNames);
  return names;
}

export async function codePathKind(root: string, relative: string, protectedDir?: string): Promise<"file" | "dir" | "missing"> {
  const realRoot = await openWorkspace(root, protectedDir);
  const normalized = relative.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
  if (!normalized) return "dir";
  const full = path.join(realRoot, ...normalized.split("/"));
  if (!(await staysInside(realRoot, full))) return "missing";
  try {
    const listed = await fs.lstat(full);
    if (listed.isSymbolicLink()) return "missing";
    if (listed.isDirectory()) return "dir";
    if (listed.isFile()) return "file";
    return "missing";
  } catch {
    return "missing";
  }
}

export async function readCodeFile(root: string, relative: string, protectedDir?: string): Promise<string> {
  const realRoot = await openWorkspace(root, protectedDir);
  const safe = assertCodePath(relative, false);
  const result = await executeLocalFilesystemTool("workspace_read", JSON.stringify({ path: safe }), realRoot);
  if (result.startsWith("Workspace error:")) {
    const missing = /does not exist/.test(result);
    throw new CodingWorkspaceError(missing ? "Datei nicht gefunden." : "Datei konnte nicht gelesen werden.", missing ? "missing" : "denied");
  }
  return result;
}

export async function writeCodeFile(root: string, relative: string, content: string, protectedDir?: string): Promise<{ previous: string | null; bytes: number }> {
  if (typeof content !== "string" || content.includes("\0")) throw new CodingWorkspaceError("Ungültiger Dateiinhalt.", "invalid");
  const bytes = Buffer.byteLength(content);
  if (bytes > MAX_WORKSPACE_FILE_BYTES) throw new CodingWorkspaceError("Datei überschreitet 1 MiB.", "invalid");
  const realRoot = await openWorkspace(root, protectedDir);
  const safe = assertCodePath(relative, true);
  let previous: string | null = null;
  try { previous = await readCodeFile(realRoot, safe, protectedDir); }
  catch (error) {
    if (!(error instanceof CodingWorkspaceError) || error.code !== "missing") throw error;
  }
  const result = await executeLocalFilesystemTool("workspace_write", JSON.stringify({ path: safe, content }), realRoot);
  if (result.startsWith("Workspace error:")) throw new CodingWorkspaceError("Datei konnte nicht geschrieben werden.", "denied");
  return { previous, bytes };
}

export async function createProjectFile(root: string, relative: string, content: string, protectedDir?: string): Promise<{ bytes: number }> {
  try {
    await readCodeFile(root, relative, protectedDir);
    throw new CodingWorkspaceError("Datei existiert bereits.", "denied");
  } catch (error) {
    if (error instanceof CodingWorkspaceError && error.code !== "missing") throw error;
    if (!(error instanceof CodingWorkspaceError)) throw error;
  }
  const written = await writeCodeFile(root, relative, content, protectedDir);
  return { bytes: written.bytes };
}

export async function renameProjectFile(root: string, from: string, to: string, protectedDir?: string): Promise<{ path: string }> {
  const realRoot = await openWorkspace(root, protectedDir);
  const source = assertCodePath(from, true);
  const target = assertCodePath(to, true);
  if (source === target) return { path: target };
  const sourceFull = await existingFile(realRoot, source);
  const targetFull = path.join(realRoot, ...target.split("/"));
  if (!(await staysInside(realRoot, path.dirname(targetFull)))) throw new CodingWorkspaceError("Pfad darf den Arbeitsordner nicht verlassen.", "denied");
  try {
    await fs.lstat(targetFull);
    throw new CodingWorkspaceError("Zieldatei existiert bereits.", "denied");
  } catch (error) {
    if (error instanceof CodingWorkspaceError) throw error;
  }
  await fs.mkdir(path.dirname(targetFull), { recursive: true });
  await fs.rename(sourceFull, targetFull);
  return { path: target };
}

export async function deleteProjectFile(root: string, relative: string, protectedDir?: string): Promise<{ path: string }> {
  const realRoot = await openWorkspace(root, protectedDir);
  const safe = assertCodePath(relative, true);
  const full = await existingFile(realRoot, safe);
  await fs.unlink(full);
  return { path: safe };
}

export async function scanProjectTree(root: string, protectedDir?: string): Promise<{ nodes: ProjectNode[] }> {
  const realRoot = await openWorkspace(root, protectedDir);
  return { nodes: await readTree(realRoot, realRoot, 0, [], { remaining: MAX_FILES }) };
}

function assertSeparated(root: string, protectedDir: string): void {
  const protectedResolved = path.resolve(protectedDir);
  if (sameOrInside(root, protectedResolved) || sameOrInside(protectedResolved, root)) {
    throw new CodingWorkspaceError("Der Arbeitsordner darf die Anwendungsdaten weder enthalten noch darin liegen.", "denied");
  }
}

function sameOrInside(parent: string, child: string): boolean {
  const fold = (value: string) => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
  const relative = path.relative(fold(parent), fold(child));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function assertCodePath(relative: string, writing: boolean): string {
  const normalized = relative.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized || normalized.length > 1024 || normalized.includes("\0")) throw new CodingWorkspaceError("Ungültiger Pfad.", "invalid");
  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new CodingWorkspaceError("Pfad darf den Arbeitsordner nicht verlassen.", "denied");
  }
  if (segments.some((segment) => SKIP_DIRS.has(segment) || SECRET_NAME.test(segment) || LOCKFILES.has(segment))) {
    throw new CodingWorkspaceError("Dieser Pfad ist geschützt.", "denied");
  }
  const leaf = segments[segments.length - 1] ?? "";
  if (!isAllowedSourceName(leaf)) throw new CodingWorkspaceError("Nur Quelldateien sind zugelassen.", "denied");
  if (writing && LOCKFILES.has(leaf)) throw new CodingWorkspaceError("Sperrdateien werden nicht geschrieben.", "denied");
  return normalized;
}

function assertDirectoryPath(relative: string): string {
  const normalized = relative.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
  if (!normalized || normalized.length > 1024 || normalized.includes("\0")) throw new CodingWorkspaceError("Ungültiger Pfad.", "invalid");
  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new CodingWorkspaceError("Pfad darf den Arbeitsordner nicht verlassen.", "denied");
  }
  if (segments.some((segment) => SKIP_DIRS.has(segment) || SECRET_NAME.test(segment))) {
    throw new CodingWorkspaceError("Dieser Pfad ist geschützt.", "denied");
  }
  return normalized;
}

async function readIgnoreScope(rootReal: string, dir: string): Promise<IgnoreScope | null> {
  try {
    const text = await fs.readFile(path.join(dir, ".gitignore"), "utf8");
    const base = path.relative(rootReal, dir).split(path.sep).join("/");
    return { base: base === "" ? "" : base, rules: parseGitignore(text) };
  } catch {
    return null;
  }
}

async function walk(rootReal: string, dir: string, depth: number, needle: string, found: ScanEntry[], scopes: IgnoreScope[]): Promise<void> {
  if (depth > MAX_DEPTH || found.length >= MAX_FILES) return;
  const scope = await readIgnoreScope(rootReal, dir);
  if (scope) scopes.push(scope);
  let listing;
  try {
    try { listing = await fs.opendir(dir); }
    catch { throw new CodingWorkspaceError("Verzeichnis konnte nicht gelesen werden.", "failed"); }
    for await (const entry of listing) {
      if (found.length >= MAX_FILES) break;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (!(await staysInside(rootReal, full))) continue;
      const relative = path.relative(rootReal, full).split(path.sep).join("/");
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || gitignoreMatches(relative, true, scopes)) continue;
        await walk(rootReal, full, depth + 1, needle, found, scopes);
        continue;
      }
      if (!entry.isFile() || SECRET_NAME.test(entry.name) || LOCKFILES.has(entry.name)) continue;
      if (!isAllowedSourceName(entry.name)) continue;
      if (gitignoreMatches(relative, false, scopes)) continue;
      const stat = await fs.lstat(full);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || stat.size > MAX_WORKSPACE_FILE_BYTES) continue;
      if (needle && !relative.toLowerCase().includes(needle)) continue;
      found.push({ path: relative, bytes: stat.size });
    }
  } finally {
    if (scope) scopes.pop();
    await listing?.close().catch(() => undefined);
  }
}

async function readTree(rootReal: string, dir: string, depth: number, scopes: IgnoreScope[], budget: { remaining: number }): Promise<ProjectNode[]> {
  if (depth > MAX_DEPTH || budget.remaining <= 0) return [];
  const scope = await readIgnoreScope(rootReal, dir);
  if (scope) scopes.push(scope);
  let listing;
  const nodes: ProjectNode[] = [];
  try {
    try { listing = await fs.opendir(dir); }
    catch { throw new CodingWorkspaceError("Verzeichnis konnte nicht gelesen werden.", "failed"); }
    for await (const entry of listing) {
      if (budget.remaining <= 0) break;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (!(await staysInside(rootReal, full))) continue;
      const relative = path.relative(rootReal, full).split(path.sep).join("/");
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || gitignoreMatches(relative, true, scopes)) continue;
        const children = await readTree(rootReal, full, depth + 1, scopes, budget);
        budget.remaining -= 1;
        nodes.push({ name: entry.name, path: relative, kind: "dir", bytes: 0, children });
        continue;
      }
      if (!entry.isFile() || SECRET_NAME.test(entry.name) || LOCKFILES.has(entry.name)) continue;
      if (!isAllowedSourceName(entry.name)) continue;
      if (gitignoreMatches(relative, false, scopes)) continue;
      const stat = await fs.lstat(full);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || stat.size > MAX_WORKSPACE_FILE_BYTES) continue;
      budget.remaining -= 1;
      nodes.push({ name: entry.name, path: relative, kind: "file", bytes: stat.size, children: [] });
    }
  } finally {
    if (scope) scopes.pop();
    await listing?.close().catch(() => undefined);
  }
  nodes.sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || compareNames(a.name, b.name));
  return nodes;
}

export function formatProjectTree(nodes: readonly ProjectNode[], indent = 0): string {
  const lines: string[] = [];
  for (const node of nodes) {
    const pad = "  ".repeat(indent);
    if (node.kind === "dir") {
      lines.push(`${pad}${node.name}/`);
      if (node.children.length) lines.push(formatProjectTree(node.children, indent + 1));
    } else {
      lines.push(`${pad}${node.name}`);
    }
  }
  return lines.filter(Boolean).join("\n");
}

async function existingFile(rootReal: string, relative: string): Promise<string> {
  const full = path.join(rootReal, ...relative.split("/"));
  if (!(await staysInside(rootReal, full))) throw new CodingWorkspaceError("Pfad darf den Arbeitsordner nicht verlassen.", "denied");
  const stat = await fs.lstat(full);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new CodingWorkspaceError("Nur echte Dateien können verändert werden.", "denied");
  return full;
}

async function staysInside(rootReal: string, full: string): Promise<boolean> {
  try {
    const listed = await fs.lstat(full);
    if (listed.isSymbolicLink()) return false;
    const real = await fs.realpath(full);
    const relative = path.relative(rootReal, real);
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
  } catch {
    return false;
  }
}
