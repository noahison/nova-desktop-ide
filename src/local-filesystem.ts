import { constants as fsConstants } from "node:fs";
import type { Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { ChatCompletionTool } from "openai/resources/chat/completions";

export const LOCAL_WORKSPACE_DIR_NAME = "workspace";
export const MAX_WORKSPACE_FILE_BYTES = 1_048_576;
const MAX_LIST_ENTRIES = 200;
const O_NOFOLLOW = (fsConstants as typeof fsConstants & { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;

export const LOCAL_WORKSPACE_TOOLS: Extract<ChatCompletionTool, { type: "function" }>[] = [
  {
    type: "function",
    function: {
      name: "workspace_read",
      description: "Read a UTF-8 text file inside the fixed local workspace. Paths must be relative; symlinks and paths outside workspace are refused. Maximum 1 MiB.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Relative file path inside workspace/" } },
        required: ["path"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "workspace_write",
      description: "Create or replace a UTF-8 text file inside the fixed local workspace. Parent directories are created safely. Paths must be relative; symlinks and paths outside workspace are refused. Maximum 1 MiB.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path inside workspace/" },
          content: { type: "string", description: "UTF-8 text to write" },
        },
        required: ["path", "content"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "workspace_list",
      description: "List immediate entries in the fixed local workspace or one subdirectory. Symlink entries are marked and never traversed; at most 200 entries are returned.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Optional relative directory path; omit to list workspace/" } },
        additionalProperties: false,
      },
    },
  },
];

const WORKSPACE_TOOL_NAMES = new Set(LOCAL_WORKSPACE_TOOLS.map((tool) => tool.function.name));

export function isLocalWorkspaceTool(name: string): boolean {
  return WORKSPACE_TOOL_NAMES.has(name);
}

class WorkspaceToolError extends Error {}

interface Snapshot {
  path: string;
  stat: Stats;
}

interface InspectedPath {
  target: string;
  chain: Snapshot[];
  stat: Stats | null;
}

/** Execute a workspace operation. The model never supplies or overrides the root. */
export async function executeLocalFilesystemTool(
  name: string,
  rawArguments: string,
  workspaceRoot = path.resolve(process.cwd(), LOCAL_WORKSPACE_DIR_NAME),
): Promise<string> {
  try {
    const args = parseArguments(rawArguments);
    const root = await ensureWorkspaceRoot(workspaceRoot);
    if (name === "workspace_read") {
      const relative = requireString(args.path, "path");
      return await readWorkspaceFile(root, relative);
    }
    if (name === "workspace_write") {
      const relative = requireString(args.path, "path");
      const content = requireString(args.content, "content");
      return await writeWorkspaceFile(root, relative, content);
    }
    if (name === "workspace_list") {
      const relative = args.path === undefined ? "" : requireString(args.path, "path");
      return await listWorkspaceDirectory(root, relative);
    }
    return `Workspace tool '${name}' is not available.`;
  } catch (error) {
    if (error instanceof WorkspaceToolError) return `Workspace error: ${error.message}`;
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ENOENT") return "Workspace error: the requested item does not exist.";
    if (code === "EEXIST" || code === "ELOOP") return "Workspace error: the path changed or is linked; operation refused.";
    return "Workspace error: operation failed safely; no outside path was accessed.";
  }
}

function parseArguments(raw: string): Record<string, unknown> {
  let parsed: unknown;
  try { parsed = JSON.parse(raw || "{}"); }
  catch { throw new WorkspaceToolError("arguments must be a JSON object."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new WorkspaceToolError("arguments must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== "string") throw new WorkspaceToolError(`'${name}' must be text.`);
  return value;
}

function validateRelativePath(value: string, allowWorkspaceRoot: boolean): string[] {
  if (value.length > 1_024 || value.includes("\0")) throw new WorkspaceToolError("path is invalid or too long.");
  if (value === "" && allowWorkspaceRoot) return [];
  const normalized = value.replace(/\\/g, "/");
  if (normalized.startsWith("/") || path.isAbsolute(value) || path.win32.isAbsolute(value)) {
    throw new WorkspaceToolError("absolute paths are not allowed.");
  }
  const segments = normalized.split("/");
  if (!segments.length || segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new WorkspaceToolError("path traversal or empty path components are not allowed.");
  }
  const invalidName = /[\u0000-\u001f<>:"|?*]/;
  const reservedWindowsName = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;
  if (segments.some((segment) => invalidName.test(segment) || /[. ]$/.test(segment) || reservedWindowsName.test(segment))) {
    throw new WorkspaceToolError("path contains a disallowed file-name component.");
  }
  return segments;
}

async function ensureWorkspaceRoot(requestedRoot: string): Promise<string> {
  const absoluteRoot = path.resolve(requestedRoot);
  try { await fs.mkdir(absoluteRoot, { recursive: true, mode: 0o700 }); }
  catch { throw new WorkspaceToolError("the fixed workspace directory cannot be created."); }
  let rootStat: Stats;
  try { rootStat = await fs.lstat(absoluteRoot); }
  catch { throw new WorkspaceToolError("the fixed workspace directory is unavailable."); }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new WorkspaceToolError("the workspace root must be a real directory, not a symlink.");
  }
  let realRoot: string;
  try { realRoot = await fs.realpath(absoluteRoot); }
  catch { throw new WorkspaceToolError("the fixed workspace directory cannot be resolved safely."); }
  const resolvedStat = await fs.lstat(realRoot);
  if (resolvedStat.isSymbolicLink() || !resolvedStat.isDirectory()) {
    throw new WorkspaceToolError("the resolved workspace root is not a real directory.");
  }
  return realRoot;
}

function assertInsideWorkspace(root: string, candidate: string): void {
  const relative = path.relative(root, candidate);
  if (path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) {
    throw new WorkspaceToolError("path resolves outside the fixed workspace.");
  }
}

async function inspectPath(
  root: string,
  segments: string[],
  options: { createParents?: boolean; allowMissingLeaf?: boolean } = {},
): Promise<InspectedPath> {
  const rootStat = await fs.lstat(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new WorkspaceToolError("workspace root changed; operation refused.");
  }
  const chain: Snapshot[] = [{ path: root, stat: rootStat }];
  let current = root;
  if (segments.length === 0) return { target: root, chain, stat: rootStat };

  for (let index = 0; index < segments.length; index++) {
    current = path.join(current, segments[index]!);
    let currentStat: Stats;
    try {
      currentStat = await fs.lstat(current);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const isLeaf = index === segments.length - 1;
      if (code === "ENOENT" && options.createParents && !isLeaf) {
        try { await fs.mkdir(current, { mode: 0o700 }); }
        catch (mkdirError) {
          if ((mkdirError as NodeJS.ErrnoException).code !== "EEXIST") {
            throw new WorkspaceToolError("a workspace directory could not be created safely.");
          }
        }
        try { currentStat = await fs.lstat(current); }
        catch { throw new WorkspaceToolError("a workspace directory changed during creation."); }
      } else if (code === "ENOENT" && isLeaf && options.allowMissingLeaf) {
        const resolved = path.resolve(current);
        assertInsideWorkspace(root, resolved);
        return { target: resolved, chain, stat: null };
      } else if (code === "ENOENT") {
        throw new WorkspaceToolError("the requested item does not exist inside workspace.");
      } else {
        throw new WorkspaceToolError("the requested path could not be checked safely.");
      }
    }
    if (currentStat.isSymbolicLink()) throw new WorkspaceToolError("symlinks and directory junctions are not traversable.");
    if (index < segments.length - 1 && !currentStat.isDirectory()) {
      throw new WorkspaceToolError("a parent path component is not a directory.");
    }
    let real: string;
    try { real = await fs.realpath(current); }
    catch { throw new WorkspaceToolError("the requested path changed during validation."); }
    assertInsideWorkspace(root, real);
    chain.push({ path: current, stat: currentStat });
  }
  return { target: current, chain, stat: chain[chain.length - 1]!.stat };
}

function sameFile(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

async function verifyChain(root: string, snapshots: Snapshot[]): Promise<void> {
  for (const snapshot of snapshots) {
    let current: Stats;
    try { current = await fs.lstat(snapshot.path); }
    catch { throw new WorkspaceToolError("a workspace path changed during validation."); }
    if (current.isSymbolicLink() || !sameFile(current, snapshot.stat)) {
      throw new WorkspaceToolError("a symlink or replaced path was detected; operation refused.");
    }
    let real: string;
    try { real = await fs.realpath(snapshot.path); }
    catch { throw new WorkspaceToolError("a workspace path changed during validation."); }
    assertInsideWorkspace(root, real);
  }
}

async function verifyOpenedFile(root: string, target: string, opened: Stats, expected: Stats | null): Promise<void> {
  if (!opened.isFile() || opened.nlink > 1) {
    throw new WorkspaceToolError("only regular, non-hardlinked workspace files are allowed.");
  }
  let current: Stats;
  try { current = await fs.lstat(target); }
  catch { throw new WorkspaceToolError("the file path changed during validation."); }
  if (current.isSymbolicLink() || !current.isFile() || !sameFile(opened, current) || (expected && !sameFile(expected, current))) {
    throw new WorkspaceToolError("a symlink or replaced file was detected; operation refused.");
  }
  if (current.nlink > 1) throw new WorkspaceToolError("hardlinked files are not allowed in workspace.");
  let real: string;
  try { real = await fs.realpath(target); }
  catch { throw new WorkspaceToolError("the file path changed during validation."); }
  assertInsideWorkspace(root, real);
  const realStat = await fs.stat(real);
  if (!sameFile(opened, realStat)) throw new WorkspaceToolError("the opened file does not match its in-workspace path.");
}

async function readWorkspaceFile(root: string, relative: string): Promise<string> {
  const segments = validateRelativePath(relative, false);
  const inspected = await inspectPath(root, segments);
  const expected = inspected.stat!;
  if (!expected.isFile() || expected.nlink > 1) {
    throw new WorkspaceToolError("only regular, non-hardlinked workspace files can be read.");
  }
  await verifyChain(root, inspected.chain.slice(0, -1));
  let handle: Awaited<ReturnType<typeof fs.open>>;
  try { handle = await fs.open(inspected.target, fsConstants.O_RDONLY | O_NOFOLLOW); }
  catch { throw new WorkspaceToolError("the file could not be opened safely."); }
  try {
    const opened = await handle.stat();
    await verifyChain(root, inspected.chain.slice(0, -1));
    await verifyOpenedFile(root, inspected.target, opened, expected);
    if (opened.size > MAX_WORKSPACE_FILE_BYTES) throw new WorkspaceToolError("file exceeds the 1 MiB read limit.");
    const buffer = Buffer.alloc(MAX_WORKSPACE_FILE_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (bytesRead > MAX_WORKSPACE_FILE_BYTES) throw new WorkspaceToolError("file exceeds the 1 MiB read limit.");
    try { return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, bytesRead)); }
    catch { throw new WorkspaceToolError("file is not valid UTF-8 text."); }
  } finally {
    await handle.close();
  }
}

async function writeWorkspaceFile(root: string, relative: string, content: string): Promise<string> {
  const segments = validateRelativePath(relative, false);
  const data = Buffer.from(content, "utf8");
  if (data.byteLength > MAX_WORKSPACE_FILE_BYTES) throw new WorkspaceToolError("content exceeds the 1 MiB write limit.");
  const inspected = await inspectPath(root, segments, { createParents: true, allowMissingLeaf: true });
  const expected = inspected.stat;
  if (expected && (!expected.isFile() || expected.nlink > 1)) {
    throw new WorkspaceToolError("only regular, non-hardlinked workspace files can be written.");
  }
  const parents = expected ? inspected.chain.slice(0, -1) : inspected.chain;
  await verifyChain(root, parents);

  let handle: Awaited<ReturnType<typeof fs.open>>;
  if (expected) {
    try { handle = await fs.open(inspected.target, fsConstants.O_RDWR | O_NOFOLLOW); }
    catch { throw new WorkspaceToolError("the existing file could not be opened safely."); }
  } else {
    try { handle = await fs.open(inspected.target, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | O_NOFOLLOW, 0o600); }
    catch { throw new WorkspaceToolError("the new file path already exists or changed; operation refused."); }
  }

  try {
    const opened = await handle.stat();
    await verifyChain(root, parents);
    await verifyOpenedFile(root, inspected.target, opened, expected);
    if (expected) await handle.truncate(0);
    await handle.writeFile(data);
    await handle.sync();
    await verifyChain(root, parents);
    await verifyOpenedFile(root, inspected.target, await handle.stat(), opened);
    return `Wrote ${data.byteLength} UTF-8 bytes to ${segments.join("/")}.`;
  } finally {
    await handle.close();
  }
}

async function listWorkspaceDirectory(root: string, relative: string): Promise<string> {
  const segments = validateRelativePath(relative, true);
  const inspected = await inspectPath(root, segments);
  if (!inspected.stat?.isDirectory()) throw new WorkspaceToolError("the requested workspace path is not a directory.");
  await verifyChain(root, inspected.chain);
  let directory: Awaited<ReturnType<typeof fs.opendir>>;
  try { directory = await fs.opendir(inspected.target); }
  catch { throw new WorkspaceToolError("the directory could not be opened safely."); }
  const entries: Array<{ name: string; type: string }> = [];
  let truncated = false;
  try {
    await verifyChain(root, inspected.chain);
    for await (const entry of directory) {
      if (entries.length >= MAX_LIST_ENTRIES) { truncated = true; break; }
      const type = entry.isSymbolicLink() ? "symlink (not traversable)" : entry.isDirectory() ? "directory" : entry.isFile() ? "file" : "other";
      entries.push({ name: entry.name, type });
    }
  } finally {
    await directory.close().catch(() => undefined);
  }
  return JSON.stringify({ path: segments.join("/") || ".", entries, truncated });
}
