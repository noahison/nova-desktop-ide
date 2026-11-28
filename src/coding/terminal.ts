import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { openWorkspace } from "./workspace.js";

const TOKEN = /^[A-Za-z0-9_.:@/=+-]{1,80}$/;
const OUTPUT_LIMIT = 64_000;

export class CodingCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodingCommandError";
  }
}

export interface CommandCapture {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface CommandResult extends CommandCapture {
  command: string;
  output: string;
}

export interface CommandHooks {
  dataDir?: string;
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
export function parseDevCommand(command: string): string[] {
  if (typeof command !== "string") throw new CodingCommandError("Ungültiger Befehl.");
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > 120 || /[\0\r\n;&|`$<>(){}\\'"%]/.test(trimmed)) {
    throw new CodingCommandError("Der Befehl enthält nicht erlaubte Zeichen.");
  }
  const argv = trimmed.split(/\s+/);
  if (!isAllowed(argv)) {
    throw new CodingCommandError("Freigegeben sind nur: pnpm test, pnpm run typecheck, pnpm run test, npm test, npm run typecheck, git status und git diff.");
  }
  return argv;
}

export async function runWorkspaceCommand(root: string, argv: string[], hooks: CommandHooks = {}): Promise<CommandResult> {
  const allowed = parseDevCommand(argv.join(" "));
  const realRoot = await openWorkspace(root, hooks.dataDir);
  const file = (hooks.resolve ?? resolveBin)(allowed[0]!);
  if (!file) throw new CodingCommandError(`'${allowed[0]}' wurde im PATH nicht gefunden.`);
  const captured = await (hooks.launch ?? captureProcess)(file, allowed.slice(1), realRoot);
  const output = [captured.stdout, captured.stderr].filter(Boolean).join("\n").slice(0, OUTPUT_LIMIT);
  return { command: allowed.join(" "), ...captured, output };
}

export function captureProcess(file: string, args: string[], cwd: string, timeoutMs = 120_000): Promise<CommandCapture> {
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
    const child = spawn(command, commandArgs, { cwd, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], windowsVerbatimArguments: command !== file });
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

function isAllowed(argv: string[]): boolean {
  if (argv.length < 2 || argv.some((part) => !TOKEN.test(part))) return false;
  const [bin, first, second] = argv;
  if ((bin === "pnpm" || bin === "npm") && first === "test" && argv.length === 2) return true;
  if ((bin === "pnpm" || bin === "npm") && first === "run" && (second === "test" || second === "typecheck") && argv.length === 3) return true;
  if (bin === "git" && first === "status" && (argv.length === 2 || (argv.length === 3 && second === "--short"))) return true;
  if (bin === "git" && first === "diff" && (argv.length === 2 || (argv.length === 3 && second === "--stat"))) return true;
  return false;
}

function resolveBin(name: string): string | null {
  if (!/^(?:pnpm|npm|git)$/.test(name)) return null;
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

function quoteCmd(value: string): string {
  if (/[\0\r\n"&|<>^%!`]/.test(value)) throw new CodingCommandError("Der Programmpfad ist nicht sicher ausführbar.");
  return `"${value}"`;
}

function clip(current: string, next: string): string {
  if (current.length >= OUTPUT_LIMIT) return current;
  return (current + next).slice(0, OUTPUT_LIMIT);
}
