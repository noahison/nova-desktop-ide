import fs from "node:fs";
import path from "node:path";

/** Shown when a Git command is requested outside a repository (no shell). */
export const NO_GIT_REPO_MESSAGE =
  "Kein Git-Repository – nutze Dateisystem-Tools wie Verzeichnislisting und Dateilesen.";

export const GIT_REPEAT_BLOCKED_MESSAGE =
  "Git-Status (oder derselbe Git-Befehl) wurde bereits ohne Repository bzw. mit Fehler ausgeführt. Rufe git status nicht erneut auf; nutze Verzeichnislisting und Dateilesen.";

/**
 * True when `root` looks like a Git working tree (`.git` file or directory).
 * Does not spawn git — used as a preflight before allowlisted git commands.
 */
export function workspaceHasGitMetadata(root: string): boolean {
  try {
    const gitPath = path.join(root, ".git");
    const stat = fs.lstatSync(gitPath);
    return stat.isDirectory() || stat.isFile();
  } catch {
    return false;
  }
}
