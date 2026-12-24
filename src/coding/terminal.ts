import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { classifyDevCommand, CodingCommandError, guardGitArgs, type ClassifiedCommand, type CommandRisk } from "./command-policy.js";
import { NO_GIT_REPO_MESSAGE, workspaceHasGitMetadata } from "./git-repo.js";
import { openWorkspace } from "./workspace.js";

export { NO_GIT_REPO_MESSAGE, workspaceHasGitMetadata } from "./git-repo.js";

const OUTPUT_LIMIT = 64_000;
const SCRIPT_NAME = /^[A-Za-z0-9:_-]{1,48}$/;

export { classifyDevCommand, CodingCommandError, guardGitArgs, type ClassifiedCommand, type CommandRisk };

export interface CommandCapture {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface CommandResult extends CommandCapture {
  command: string;
  output: string;
  risk?: CommandRisk;
}

export interface CommandHooks {
  dataDir?: string;
  /** Required for `build` and `install`. The caller must have shown that exact risk. */
  risk?: CommandRisk;
  resolve?: (name: string) => string | null;
  launch?: (file: string, args: string[], cwd: string, timeoutMs?: number) => Promise<CommandCapture>;
}

export type DevScript = "test" | "typecheck" | "status" | "diff";

export function argvForScript(script: DevScript): string[] {
  if (script === "test") return ["pnpm", "test"];
  if (script === "typecheck") return ["pnpm", "run", "typecheck"];
  if (script === "status") return ["git", "status", "--short"];
  return ["git", "diff", "--stat"];
}

/** Accept only fixed development commands. The value is never passed to a shell. */
export function parseDevCommand(command: string, scripts?: ReadonlySet<string>): string[] {
  return classifyDevCommand(command, scripts).argv;
}

export async function inspectWorkspaceCommand(root: string, command: string, dataDir?: string): Promise<ClassifiedCommand> {
  const realRoot = await openWorkspace(root, dataDir);
  return classifyDevCommand(command, await readProjectScripts(realRoot));
}

export async function runWorkspaceCommand(root: string, argv: string[], hooks: CommandHooks = {}): Promise<CommandResult> {
  const realRoot = await openWorkspace(root, hooks.dataDir);
  const allowed = classifyDevCommand(argv.join(" "), await readProjectScripts(realRoot));
  assertAcknowledged(allowed.risk, hooks.risk);
  if (allowed.argv[0] === "git" && !workspaceHasGitMetadata(realRoot)) {
    return {
      command: allowed.command,
      exitCode: 0,
      stdout: NO_GIT_REPO_MESSAGE,
      stderr: "",
      timedOut: false,
      output: NO_GIT_REPO_MESSAGE,
      risk: allowed.risk,
    };
  }
  const file = (hooks.resolve ?? resolveWorkspaceBin)(allowed.argv[0]!);
  if (!file) throw new CodingCommandError(`'${allowed.argv[0]}' wurde im PATH nicht gefunden.`);
  const args = isGitBinary(file) ? guardGitArgs(allowed.argv.slice(1)) : allowed.argv.slice(1);
  const captured = await (hooks.launch ?? captureProcess)(file, args, realRoot);
  const output = [captured.stdout, captured.stderr].filter(Boolean).join("\n").slice(0, OUTPUT_LIMIT);
  return { command: allowed.command, ...captured, output, risk: allowed.risk };
}

/** Script names from the workspace package.json. A symlink is ignored so the allowlist cannot be pointed outside the folder. */
export async function readProjectScripts(root: string): Promise<Set<string>> {
  const file = path.join(root, "package.json");
  let listed: fs.Stats;
  try { listed = await fs.promises.lstat(file); }
  catch { return new Set(); }
  if (listed.isSymbolicLink() || !listed.isFile() || listed.size > 1_048_576) return new Set();
  let text: string;
  try { text = await fs.promises.readFile(file, "utf8"); }
  catch { return new Set(); }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.includes("\0")) return new Set();
  let parsed: unknown;
  try { parsed = JSON.parse(text); }
  catch { return new Set(); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new Set();
  const scripts = (parsed as { scripts?: unknown }).scripts;
  if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) return new Set();
  const names = new Set<string>();
  for (const name of Object.keys(scripts)) {
    if (SCRIPT_NAME.test(name)) names.add(name);
  }
  return names;
}

export function resolveWorkspaceBin(name: string): string | null {
  if (!/^(?:pnpm|npm|git|arduino-cli)$/.test(name)) return null;
  const pathEnv = process.env.PATH || process.env.Path || "";
  const extensions = process.platform === "win32" ? [".cmd", ".exe", ".bat", ""] : [""];
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    for (const extension of extensions) {
      const candidate = path.join(dir, name + extension);
      try {
        const stat = fs.lstatSync(candidate);
        if (stat.isFile() || stat.isSymbolicLink()) return candidate;
      } catch { /* next candidate */ }
    }
  }
  return null;
}

export function captureProcess(file: string, args: string[], cwd: string, timeoutMs = 120_000, extraEnv?: NodeJS.ProcessEnv): Promise<CommandCapture> {
  return new Promise((resolve, reject) => {
    let command = file;
    let commandArgs = args;
    try {
      if (process.platform === "win32" && /\.(?:cmd|bat)$/i.test(file)) {
        const shell = process.env.ComSpec && path.isAbsolute(process.env.ComSpec) ? process.env.ComSpec : "cmd.exe";
        const inner = [quoteCmd(file), ...args.map(quoteCmd)].join(" ");
        command = shell;
        commandArgs = ["/d", "/s", "/c", `"${inner}"`];
      }
    } catch (error) {
      reject(error);
      return;
    }
    const env = extraEnv ? { ...process.env, ...extraEnv } : undefined;
    if (env && extraEnv) {
      for (const [key, value] of Object.entries(extraEnv)) {
        if (value === undefined) delete env[key];
      }
    }
    const child = spawn(command, commandArgs, {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      windowsVerbatimArguments: command !== file,
      env,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    const finish = (result: CommandCapture) => { if (!settled) { settled = true; resolve(result); } };
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => { stdout = clip(stdout, chunk.toString("utf8")); });
    child.stderr?.on("data", (chunk: Buffer) => { stderr = clip(stderr, chunk.toString("utf8")); });
    child.on("error", () => {
      clearTimeout(timer);
      if (!settled) { settled = true; reject(new CodingCommandError("Befehl konnte nicht gestartet werden.")); }
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      finish({ exitCode: code, stdout, stderr, timedOut });
    });
  });
}

function assertAcknowledged(risk: CommandRisk, given: CommandRisk | undefined): void {
  if (risk !== "build" && risk !== "install") return;
  if (given === risk) return;
  throw new CodingCommandError(risk === "install"
    ? "Paketinstallationen brauchen eine ausdrückliche Freigabe."
    : "Builds brauchen eine ausdrückliche Freigabe.");
}

function isGitBinary(file: string): boolean {
  return /^git(?:\.(?:exe|cmd|bat))?$/i.test(path.basename(file));
}

function quoteCmd(value: string): string {
  if (/[\0\r\n"&|<>^%!`]/.test(value)) throw new CodingCommandError("Der Programmpfad ist nicht sicher ausführbar.");
  return `"${value}"`;
}

function clip(current: string, next: string): string {
  if (current.length >= OUTPUT_LIMIT) return current;
  return (current + next).slice(0, OUTPUT_LIMIT);
}
