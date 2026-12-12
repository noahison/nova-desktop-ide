import { guardGitArgs } from "./command-policy.js";
import { captureProcess, resolveWorkspaceBin, type CommandCapture } from "./terminal.js";
import { openWorkspace } from "./workspace.js";

const SECRET = /^(?:\.env(?:\..*)?|wallet\.json|credentials\.json|id_rsa|id_ed25519|.*\.(?:pem|key|p12))$/i;
const SAFE_SEGMENT = /^(?!^(?:\.|\.\.|\.git|node_modules)$)[^\0\r\n/\\;&|`$<>^%!]+$/;
const MESSAGE_LIMIT = 100;

export class CodingGitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodingGitError";
  }
}

export interface GitFile {
  path: string;
  status: string;
}

export interface GitCommitInfo {
  hash: string;
  subject: string;
  date: string;
}

export interface GitSnapshot {
  available: boolean;
  branch: string;
  files: GitFile[];
  commits: GitCommitInfo[];
  skipped: string[];
}

export interface GitCommitResult {
  hash: string;
  message: string;
  files: string[];
  skipped: string[];
}

export interface GitHooks {
  dataDir?: string;
  run?: (root: string, args: string[]) => Promise<CommandCapture>;
}

/** Undo git's core.quotepath C quoting so Windows names with spaces or non-ASCII stay visible. */
export function unquoteGitPath(filePath: string): string {
  if (!(filePath.startsWith("\"") && filePath.endsWith("\"") && filePath.length >= 2)) return filePath;
  const inner = filePath.slice(1, -1);
  const bytes: number[] = [];
  for (let index = 0; index < inner.length; index += 1) {
    if (inner[index] === "\\" && index + 1 < inner.length) {
      const next = inner[index + 1]!;
      if (next === "\\" || next === "\"") {
        bytes.push(next.charCodeAt(0));
        index += 1;
        continue;
      }
      const octal = inner.slice(index + 1, index + 4);
      if (/^[0-7]{3}$/.test(octal)) {
        bytes.push(Number.parseInt(octal, 8));
        index += 3;
        continue;
      }
    }
    const code = inner.charCodeAt(index);
    bytes.push(code > 255 ? 0x3f : code);
  }
  return Buffer.from(bytes).toString("utf8");
}

export function isCommitPath(relative: string): boolean {
  const normalized = relative.replace(/\\/g, "/");
  if (!normalized || normalized.length > 240 || normalized.startsWith("/") || normalized.includes("\0")) return false;
  return normalized.split("/").every((segment) => SAFE_SEGMENT.test(segment) && !SECRET.test(segment));
}

export function assertCommitMessage(message: string): string {
  const trimmed = typeof message === "string" ? message.trim() : "";
  if (!trimmed || trimmed.length > MESSAGE_LIMIT || trimmed.startsWith("-") || /[\0\r\n;&|`$<>^%!\\]/.test(trimmed)) {
    throw new CodingGitError("Die Commit-Nachricht ist ungültig.");
  }
  return trimmed;
}

/** One-line conventional message derived from the committable paths. */
export function draftCommitMessage(files: readonly GitFile[]): string {
  if (!files.length) return "";
  const paths = files.map((file) => file.path);
  const tests = paths.every((file) => /(?:^|\/)__tests__\//.test(file) || /\.(?:test|spec)\.[a-z]+$/i.test(file));
  const added = files.every((file) => file.status === "??" || file.status === "A");
  const kind = tests ? "test" : added ? "feat" : "fix";
  const verb = kind === "test" ? "cover" : kind === "feat" ? "add" : "update";
  const label = paths.length === 1 ? paths[0]! : `${paths[0]} (+${paths.length - 1})`;
  return `${kind}: ${verb} ${label}`.slice(0, MESSAGE_LIMIT);
}

export function parseGitStatus(stdout: string): { branch: string; files: GitFile[]; skipped: string[] } {
  const files: GitFile[] = [];
  const skipped: string[] = [];
  let branch = "";
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line) continue;
    if (line.startsWith("## ")) {
      branch = cleanBranch(line.slice(3).trim());
      continue;
    }
    if (line.length < 4) continue;
    const xy = line.slice(0, 2);
    let filePath = line.slice(3).trim();
    const renamed = filePath.split(" -> ");
    if (renamed.length === 2 && renamed[1]) filePath = renamed[1];
    filePath = unquoteGitPath(filePath);
    if (!isCommitPath(filePath)) {
      if (filePath && !filePath.includes("..") && !filePath.includes("\0")) skipped.push(filePath.slice(0, 240));
      continue;
    }
    const status = xy === "??" ? "??" : xy.replace(/ /g, "") || "?";
    files.push({ path: filePath, status });
    if (files.length >= 100) break;
  }
  return { branch, files, skipped: skipped.slice(0, 20) };
}

export function parseGitLog(stdout: string): GitCommitInfo[] {
  const commits: GitCommitInfo[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const hash = parts[0] ?? "";
    const date = parts[parts.length - 1] ?? "";
    const subject = parts.slice(1, -1).join(" ").trim();
    if (!/^[0-9a-f]{4,40}$/i.test(hash) || !/^\d{4}-\d{2}-\d{2}/.test(date)) continue;
    commits.push({ hash, subject: subject.replace(/[\0\r\n]/g, " ").slice(0, 120), date: date.slice(0, 40) });
    if (commits.length >= 12) break;
  }
  return commits;
}

export async function readGitWorkspace(root: string, hooks: GitHooks = {}): Promise<GitSnapshot> {
  const realRoot = await openWorkspace(root, hooks.dataDir);
  const run = hooks.run ?? defaultGit;
  const status = await run(realRoot, ["status", "--porcelain=v1", "-b"]);
  if (status.timedOut) throw new CodingGitError("Git-Status hat das Zeitlimit überschritten.");
  if (status.exitCode !== 0) return { available: false, branch: "", files: [], commits: [], skipped: [] };
  const parsed = parseGitStatus(status.stdout);
  const log = await run(realRoot, ["log", "-n", "12", "--pretty=format:%h%x09%s%x09%aI", "--no-decorate"]);
  const commits = !log.timedOut && log.exitCode === 0 ? parseGitLog(log.stdout) : [];
  return { available: true, branch: parsed.branch, files: parsed.files, commits, skipped: parsed.skipped };
}

/**
 * Stage only the given safe paths, or every committable dirty path when
 * `paths` is omitted. Secrets and files outside the status list are skipped.
 * Hooks stay enabled; `--no-verify` is never passed.
 */
export async function commitGitWorkspace(root: string, message: string, paths: readonly string[] | undefined, hooks: GitHooks = {}): Promise<GitCommitResult> {
  const text = assertCommitMessage(message);
  const snapshot = await readGitWorkspace(root, hooks);
  if (!snapshot.available) throw new CodingGitError("Dieser Ordner ist kein Git-Repository.");
  const dirty = new Set(snapshot.files.map((file) => file.path));
  const rejected: string[] = [];
  const files: string[] = [];
  for (const relative of paths ?? snapshot.files.map((file) => file.path)) {
    if (typeof relative !== "string" || !isCommitPath(relative) || !dirty.has(relative) || files.includes(relative)) {
      if (typeof relative === "string" && relative && !files.includes(relative)) rejected.push(relative.slice(0, 240));
      continue;
    }
    files.push(relative);
  }
  if (!files.length) {
    throw new CodingGitError(snapshot.skipped.length || rejected.length
      ? "Geschützte oder unveränderte Dateien werden nicht committed."
      : "Keine Änderungen zum Committen.");
  }
  const realRoot = await openWorkspace(root, hooks.dataDir);
  const run = hooks.run ?? defaultGit;
  const added = await run(realRoot, ["add", "--", ...files]);
  if (added.timedOut || added.exitCode !== 0) throw new CodingGitError(clipGit(added.stderr || added.stdout) || "Dateien konnten nicht vorgemerkt werden.");
  const committed = await run(realRoot, ["commit", "-m", text, "--", ...files]);
  if (committed.timedOut) throw new CodingGitError("Der Commit hat das Zeitlimit überschritten.");
  if (committed.exitCode !== 0) throw new CodingGitError(clipGit(committed.stderr || committed.stdout) || "Commit fehlgeschlagen.");
  const head = await run(realRoot, ["rev-parse", "--short", "HEAD"]);
  const hash = head.stdout.trim();
  if (head.exitCode !== 0 || !/^[0-9a-f]{4,40}$/i.test(hash)) throw new CodingGitError("Commit konnte nicht bestätigt werden.");
  return { hash, message: text, files, skipped: [...snapshot.skipped, ...rejected].slice(0, 20) };
}

/** Text diff for one workspace-relative path. Untracked files return an empty diff. */
export async function diffGitFile(root: string, relative: string, hooks: GitHooks = {}): Promise<{ path: string; diff: string }> {
  if (!isCommitPath(relative)) throw new CodingGitError("Ungültiger Pfad.");
  const realRoot = await openWorkspace(root, hooks.dataDir);
  const run = hooks.run ?? defaultGit;
  const staged = await run(realRoot, ["diff", "--cached", "--", relative]);
  const unstaged = await run(realRoot, ["diff", "--", relative]);
  if (staged.timedOut || unstaged.timedOut) throw new CodingGitError("Diff hat das Zeitlimit überschritten.");
  const diff = [staged.stdout, unstaged.stdout].filter((part) => part.trim()).join("\n");
  return { path: relative, diff };
}

async function defaultGit(root: string, args: string[]): Promise<CommandCapture> {
  const file = resolveWorkspaceBin("git");
  if (!file) throw new CodingGitError("Git wurde nicht gefunden.");
  return captureProcess(file, guardGitArgs(args), root, 120_000, {
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "Never",
    GIT_EXTERNAL_DIFF: undefined,
    GIT_CONFIG_PARAMETERS: "",
    GIT_CONFIG_COUNT: "0",
  });
}

function cleanBranch(head: string): string {
  let name = head;
  if (head.startsWith("No commits yet on ")) name = head.slice("No commits yet on ".length);
  else if (head.startsWith("Initial commit on ")) name = head.slice("Initial commit on ".length);
  else if (head.startsWith("HEAD")) name = "HEAD";
  else name = head.split("...")[0] ?? "";
  const branch = name.trim().split(" ")[0] ?? "";
  if (!branch || branch.length > 200 || /[\0\r\n]/.test(branch)) return "";
  return branch;
}

function clipGit(value: string): string {
  return value.replace(/[\0\r]/g, "").trim().slice(0, 500);
}
