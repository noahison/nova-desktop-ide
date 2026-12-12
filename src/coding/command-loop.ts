/**
 * Blocks repeating failed git probes inside one agent run (e.g. no .git → git status loop).
 * Non-git test commands may be retried after a correction edit.
 */

export class FailedCommandLoopGuard {
  private readonly failedGit = new Map<string, string>();

  /** Stable key for argv / command string. */
  keyFor(command: string): string {
    return command.trim().replace(/\s+/g, " ").toLowerCase();
  }

  noteFailure(command: string, detail: string): void {
    const key = this.keyFor(command);
    if (!/^git\b/i.test(key)) return;
    this.failedGit.set(key, detail.slice(0, 400));
  }

  /** Returns a block message when this git command already failed once in the run. */
  blockReason(command: string): string | null {
    const key = this.keyFor(command);
    if (!this.failedGit.has(key)) return null;
    return "Git-Status (oder derselbe Git-Befehl) wurde bereits ohne Erfolg ausgeführt. Rufe git status nicht erneut auf; nutze Verzeichnislisting und Dateilesen.";
  }
}
