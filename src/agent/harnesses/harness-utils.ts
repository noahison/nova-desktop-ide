import path from "node:path";

const MAX_EXEC_OUTPUT = 16_000;

export function confineToWorkspace(
  filePath: string,
  allowedRoot: string,
): string | { error: string } {
  const expanded = filePath.startsWith("~")
    ? path.join(allowedRoot, filePath.slice(1))
    : filePath;
  const resolved = path.resolve(allowedRoot, expanded);
  if (resolved !== allowedRoot && !resolved.startsWith(allowedRoot + path.sep)) {
    return { error: `Blocked: path "${filePath}" resolves outside workspace (${allowedRoot})` };
  }
  return resolved;
}

export function formatExecResult(stdout: string, stderr: string): string {
  const out = stdout.length > MAX_EXEC_OUTPUT
    ? stdout.slice(0, MAX_EXEC_OUTPUT) + `\n[TRUNCATED: ${stdout.length - MAX_EXEC_OUTPUT} chars]`
    : stdout;
  const err = stderr.length > 4000
    ? stderr.slice(0, 4000) + "\n[TRUNCATED]"
    : stderr;
  return err ? `stdout:\n${out}\nstderr:\n${err}` : out || "(no output)";
}
