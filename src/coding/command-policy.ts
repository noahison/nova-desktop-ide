/**
 * Allowlist for workspace commands. The command string is split into
 * arguments and later passed to `spawn` with `shell: false`. It is never
 * interpolated into a shell.
 */

export type CommandRisk = "read" | "test" | "build" | "install";

export interface ClassifiedCommand {
  argv: string[];
  command: string;
  risk: CommandRisk;
}

const TOKEN = /^[A-Za-z0-9_.:@/=+-]{1,80}$/;
const SCRIPT = /^[A-Za-z0-9:_-]{1,48}$/;
const TEST_SCRIPT = /^(?:[A-Za-z0-9_-]+:)*(?:e2e|eslint|test|spec|typecheck|lint|check)(?:[:_-][A-Za-z0-9_-]+)*$/;
const BUILD_SCRIPT = /^(?:[A-Za-z0-9_-]+:)*(?:build|compile|bundle)(?:[:_-][A-Za-z0-9_-]+)*$/;
const PACKAGE = /^(?:@[A-Za-z0-9._-]+\/)?[A-Za-z0-9._-]{1,64}(?:@[A-Za-z0-9._+-]{1,32})?$/;
const INSTALL_FLAGS = new Set(["--frozen-lockfile", "--ignore-scripts", "--offline", "--prefer-offline"]);
const MAX_COMMAND = 240;
const FQBN = /^[A-Za-z0-9._-]+:[A-Za-z0-9._-]+:[A-Za-z0-9._-]+$/;
const SKETCH_DIR = /^(?:\.|[A-Za-z0-9._-]{1,64}(?:\/[A-Za-z0-9._-]{1,64}){0,4})$/;

export class CodingCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodingCommandError";
  }
}

/** Classify one allowlisted command. `scripts` are the names from the workspace package.json. */
export function classifyDevCommand(command: string, scripts: ReadonlySet<string> = new Set()): ClassifiedCommand {
  if (typeof command !== "string") throw new CodingCommandError("Ungültiger Befehl.");
  const trimmed = command.trim();
  if (!trimmed || trimmed.length > MAX_COMMAND || /[\0\r\n;&|`$<>(){}\\'"%]/.test(trimmed)) {
    throw new CodingCommandError("Der Befehl enthält nicht erlaubte Zeichen.");
  }
  const argv = trimmed.split(/\s+/);
  if (argv.length > 8 || argv.some((part) => !TOKEN.test(part))) {
    throw new CodingCommandError("Der Befehl enthält nicht erlaubte Zeichen.");
  }
  const classified = classifyArgv(argv, scripts);
  if (classified) return classified;
  if (argv.length === 3 && (argv[0] === "pnpm" || argv[0] === "npm") && argv[1] === "run" && argv[2] && SCRIPT.test(argv[2])) {
    if (argv[2] !== "test" && argv[2] !== "typecheck" && !scripts.has(argv[2])) {
      throw new CodingCommandError("Das Skript steht nicht in package.json.");
    }
    throw new CodingCommandError("Dieses Skript ist keine Prüfung und kein Build.");
  }
  throw new CodingCommandError("Freigegeben sind nur Git-Lesezugriff, Tests, Builds und Paketinstallationen. Keine Shell und kein git push.");
}

/**
 * Git is invoked with a fixed prefix so a repository alias cannot turn
 * `status` into a shell command, and fsmonitor/ssh from repo config stay off.
 * Commit hooks are left enabled.
 */
export function guardGitArgs(args: readonly string[]): string[] {
  const command = args.find((arg) => !arg.startsWith("-"));
  const prefix = ["-c", "core.fsmonitor=", "-c", "core.sshCommand=", "-c", "protocol.allow=never"];
  if (command && /^[a-z][a-z-]*$/.test(command)) prefix.push("-c", `alias.${command}=`);
  const rest = args[0] === "--no-pager" ? args.slice(1) : [...args];
  return [...prefix, "--no-pager", ...rest];
}

function classifyArgv(argv: string[], scripts: ReadonlySet<string>): ClassifiedCommand | null {
  const [bin, first, second, third, fourth] = argv;
  const command = argv.join(" ");
  const done = (risk: CommandRisk): ClassifiedCommand => ({ argv: [...argv], command, risk });
  if (bin === "git" && first === "status" && (argv.length === 2 || (argv.length === 3 && second === "--short"))) return done("read");
  if (bin === "git" && first === "diff" && (argv.length === 2 || (argv.length === 3 && second === "--stat"))) return done("read");
  if (bin === "git" && first === "branch" && argv.length === 3 && second === "--show-current") return done("read");
  if (bin === "git" && first === "log" && argv.length === 3 && second === "--oneline") return done("read");
  if (bin === "git" && first === "log" && argv.length === 5 && second === "-n" && /^(?:[1-9]|[12]\d|30)$/.test(third ?? "") && fourth === "--oneline") return done("read");
  if ((bin === "pnpm" || bin === "npm") && first === "test" && argv.length === 2) return done("test");
  if ((bin === "pnpm" || bin === "npm") && first === "run" && argv.length === 3 && second) return classifyScript(argv, second, scripts);
  if (isInstall(argv)) return done("install");
  if (isArduinoCompile(argv)) return done("test");
  return null;
}

/** Compile-only check for a sketch folder. No upload, no shell, no extra cores. */
function isArduinoCompile(argv: string[]): boolean {
  if (argv[0] !== "arduino-cli" || argv[1] !== "compile") return false;
  if (argv.length === 2) return true;
  if (argv.length === 3 && argv[2] !== undefined && SKETCH_DIR.test(argv[2])) return true;
  if (argv.length === 4 && argv[2] === "--fqbn" && argv[3] !== undefined && FQBN.test(argv[3])) return true;
  if (argv.length === 5 && argv[2] === "--fqbn" && argv[3] !== undefined && FQBN.test(argv[3]) && argv[4] !== undefined && SKETCH_DIR.test(argv[4])) return true;
  return false;
}

function classifyScript(argv: string[], name: string, scripts: ReadonlySet<string>): ClassifiedCommand | null {
  if (!SCRIPT.test(name)) return null;
  if (name === "test" || name === "typecheck") return { argv: [...argv], command: argv.join(" "), risk: "test" };
  if (!scripts.has(name)) return null;
  if (TEST_SCRIPT.test(name)) return { argv: [...argv], command: argv.join(" "), risk: "test" };
  if (BUILD_SCRIPT.test(name)) return { argv: [...argv], command: argv.join(" "), risk: "build" };
  return null;
}

function isInstall(argv: string[]): boolean {
  const [bin, first, second] = argv;
  if (bin !== "pnpm" && bin !== "npm") return false;
  if (first === "install" && argv.length === 2) return true;
  if (first === "install" && argv.length === 3 && second !== undefined && INSTALL_FLAGS.has(second)) return true;
  const packages = argv.slice(2);
  if (packages.length < 1 || packages.length > 5 || packages.some((part) => !PACKAGE.test(part))) return false;
  if (first === "install") return true;
  return bin === "pnpm" && first === "add";
}
