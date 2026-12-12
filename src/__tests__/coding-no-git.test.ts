import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FailedCommandLoopGuard } from "../coding/command-loop.js";
import { NO_GIT_REPO_MESSAGE, workspaceHasGitMetadata } from "../coding/git-repo.js";
import { runCodingAgent } from "../coding/agent-loop.js";
import { runWorkspaceCommand } from "../coding/terminal.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function scratch(): { root: string; dataDir: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "nova-no-git-"));
  dirs.push(base);
  const root = path.join(base, "project");
  const dataDir = path.join(base, "data");
  fs.mkdirSync(root);
  fs.mkdirSync(dataDir);
  fs.writeFileSync(path.join(root, "README.md"), "# Demo\n");
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "demo", private: true }));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src", "index.ts"), "export const ok = true;\n");
  return { root, dataDir };
}

describe("workspace without .git", () => {
  it("detects missing git metadata", () => {
    const { root } = scratch();
    expect(workspaceHasGitMetadata(root)).toBe(false);
    fs.mkdirSync(path.join(root, ".git"));
    expect(workspaceHasGitMetadata(root)).toBe(true);
  });

  it("does not spawn git when the workspace has no .git", async () => {
    const { root, dataDir } = scratch();
    const launch = vi.fn();
    const result = await runWorkspaceCommand(root, ["git", "status", "--short"], {
      dataDir,
      resolve: () => "/usr/bin/git",
      launch,
    });
    expect(launch).not.toHaveBeenCalled();
    expect(result.output).toBe(NO_GIT_REPO_MESSAGE);
    expect(result.exitCode).toBe(0);
  });

  it("blocks repeating the same failed command", () => {
    const guard = new FailedCommandLoopGuard();
    expect(guard.blockReason("git status --short")).toBeNull();
    guard.noteFailure("git status --short", "exit 128");
    expect(guard.blockReason("git status --short")).toMatch(/nicht erneut|Wiederhole/i);
  });

  it("lets the coding agent finish without looping on git status", async () => {
    const { root, dataDir } = scratch();
    const launch = vi.fn();
    const actions = [
      JSON.stringify({ action: "test", script: "status" }),
      JSON.stringify({ action: "test", script: "status" }),
      JSON.stringify({ action: "read", path: "README.md" }),
      JSON.stringify({ action: "finish", summary: "Kein Git; README gelesen." }),
    ];
    let i = 0;
    const complete = vi.fn(async () => actions[Math.min(i++, actions.length - 1)]!);
    const result = await runCodingAgent({
      task: "Analysiere das Projekt",
      root,
      dataDir,
      maxSteps: 8,
      complete,
      runCommand: (cwd, argv, hooks) => runWorkspaceCommand(cwd, argv, { ...hooks, dataDir, resolve: () => "/usr/bin/git", launch }),
    });
    expect(launch).not.toHaveBeenCalled();
    expect(result.finished).toBe(true);
    expect(result.summary).toMatch(/Kein Git|README/i);
    const statusSteps = result.steps.filter((step) => step.detail.includes("Git") || step.detail.includes(NO_GIT_REPO_MESSAGE));
    expect(statusSteps.length).toBeGreaterThanOrEqual(1);
    expect(statusSteps.some((step) => /nicht erneut|Kein Git-Repository/i.test(step.detail))).toBe(true);
  });
});
