import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { summarizeFailure } from "../coding/agent-loop.js";
import { classifyDevCommand, CodingCommandError, guardGitArgs } from "../coding/command-policy.js";
import { assertCommitMessage, CodingGitError, commitGitWorkspace, draftCommitMessage, parseGitLog, parseGitStatus, readGitWorkspace, unquoteGitPath } from "../coding/git-workspace.js";
import { captureProcess, resolveWorkspaceBin, type CommandCapture } from "../coding/terminal.js";
import { createDesktopServer } from "../desktop-server.js";

const scratch: string[] = [];
let server: Server | undefined;
const token = "d".repeat(64);

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  vi.restoreAllMocks();
  for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function project(): { root: string; dataDir: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "nova-git-"));
  scratch.push(base);
  const root = path.join(base, "project");
  const dataDir = path.join(base, "data");
  fs.mkdirSync(root);
  fs.mkdirSync(dataDir);
  return { root, dataDir };
}

function capture(stdout: string, exitCode = 0): CommandCapture {
  return { exitCode, stdout, stderr: "", timedOut: false };
}

describe("command policy", () => {
  it("allows read, test, build and install commands and rejects a shell", () => {
    expect(classifyDevCommand("git status --short").risk).toBe("read");
    expect(classifyDevCommand("git log -n 12 --oneline").risk).toBe("read");
    expect(classifyDevCommand("pnpm test").risk).toBe("test");
    expect(classifyDevCommand("pnpm run test:unit", new Set(["test:unit"])).risk).toBe("test");
    expect(classifyDevCommand("pnpm run build", new Set(["build"])).risk).toBe("build");
    expect(classifyDevCommand("pnpm add left-pad").risk).toBe("install");
    expect(classifyDevCommand("npm install --ignore-scripts").risk).toBe("install");
    expect(() => classifyDevCommand("pnpm test && whoami")).toThrow(CodingCommandError);
    expect(() => classifyDevCommand("git push")).toThrow(CodingCommandError);
    expect(() => classifyDevCommand("git commit -m msg")).toThrow(CodingCommandError);
    expect(() => classifyDevCommand("pnpm run test:unit")).toThrow(/package\.json/);
    expect(() => classifyDevCommand("pnpm run deploy", new Set(["deploy"]))).toThrow(/keine Prüfung/i);
  });

  it("clears git aliases without disabling commit hooks", () => {
    const args = guardGitArgs(["status", "--porcelain=v1", "-b"]);
    expect(args).toContain("alias.status=");
    expect(args).toContain("--no-pager");
    expect(args).toContain("status");
    expect(args.join(" ")).not.toContain("core.hooksPath");
    expect(args).not.toContain("--no-verify");
  });
});

describe("git workspace", () => {
  it("summarizes a failure from the stack trace", () => {
    const summary = summarizeFailure("suite failed\nError: boom\n    at Widget (src/Widget.tsx:2:1)\n");
    expect(summary).toContain("Error: boom");
    expect(summary).toContain("src/Widget.tsx:2");
  });

  it("parses status, history and a conventional message", () => {
    const status = parseGitStatus("## No commits yet on master\n?? Widget.tsx\n?? .env\n M src/App.tsx\n");
    expect(status.branch).toBe("master");
    expect(status.files).toEqual([{ path: "Widget.tsx", status: "??" }, { path: "src/App.tsx", status: "M" }]);
    expect(status.skipped).toContain(".env");
    const quoted = parseGitStatus("## main\n?? \"My File.tsx\"\n?? \"Gr\\303\\274\\303\\237e.md\"\n");
    expect(quoted.files.map((file) => file.path)).toEqual(["My File.tsx", "Grüße.md"]);
    expect(unquoteGitPath("\"a\\\"b\"")).toBe("a\"b");
    expect(parseGitLog("abc1234\tfeat: start\t2026-01-02T03:04:05Z\n")).toEqual([
      { hash: "abc1234", subject: "feat: start", date: "2026-01-02T03:04:05Z" },
    ]);
    expect(draftCommitMessage([{ path: "src/Widget.tsx", status: "M" }])).toBe("fix: update src/Widget.tsx");
    expect(draftCommitMessage([{ path: "src/Widget.tsx", status: "??" }])).toBe("feat: add src/Widget.tsx");
    expect(draftCommitMessage([{ path: "src/Widget.test.tsx", status: "M" }])).toBe("test: cover src/Widget.test.tsx");
    expect(draftCommitMessage([])).toBe("");
    expect(assertCommitMessage("  fix: update widget  ")).toBe("fix: update widget");
    expect(() => assertCommitMessage("fix: line\nmore")).toThrow(CodingGitError);
    expect(() => assertCommitMessage("--amend")).toThrow(CodingGitError);
  });

  it("commits only the safe dirty paths and never passes --no-verify", async () => {
    const { root, dataDir } = project();
    const calls: string[][] = [];
    const run = async (_workspace: string, args: string[]): Promise<CommandCapture> => {
      calls.push(args);
      if (args[0] === "status") return capture("## main\n M Widget.tsx\n?? .env\n");
      if (args[0] === "log") return capture("abc1234\told\t2026-01-01T00:00:00Z\n");
      if (args[0] === "rev-parse") return capture("def5678\n");
      return capture("");
    };
    const result = await commitGitWorkspace(root, "fix: update Widget.tsx", undefined, { dataDir, run });
    expect(result).toMatchObject({ hash: "def5678", message: "fix: update Widget.tsx", files: ["Widget.tsx"] });
    expect(result.skipped).toContain(".env");
    expect(calls.find((argv) => argv[0] === "add")).toEqual(["add", "--", "Widget.tsx"]);
    expect(calls.find((argv) => argv[0] === "commit")).toEqual(["commit", "-m", "fix: update Widget.tsx", "--", "Widget.tsx"]);
    expect(calls.flat()).not.toContain("--no-verify");
    await expect(commitGitWorkspace(root, "fix: secret", [".env"], { dataDir, run })).rejects.toBeInstanceOf(CodingGitError);
  });

  it("reads status through git and commits without staging secrets", async () => {
    const bin = resolveWorkspaceBin("git");
    if (!bin) return;
    const { root, dataDir } = project();
    const git = (args: string[]) => captureProcess(bin, guardGitArgs(args), root, 15_000);
    await git(["init"]);
    await git(["config", "user.email", "nova@example.com"]);
    await git(["config", "user.name", "NOVA"]);
    await git(["config", "commit.gpgsign", "false"]);
    const hooks = path.join(root, ".git", "hooks");
    fs.mkdirSync(hooks, { recursive: true });
    fs.writeFileSync(path.join(hooks, "pre-commit"), "#!/bin/sh\necho hooked > hook-ran.txt\n");
    if (process.platform !== "win32") fs.chmodSync(path.join(hooks, "pre-commit"), 0o755);
    await git(["config", "core.hooksPath", hooks]);
    await git(["config", "alias.status", "log"]);
    fs.writeFileSync(path.join(root, "Widget.tsx"), "export const Widget = () => null;\n");
    fs.writeFileSync(path.join(root, ".env"), "SECRET=1\n");
    const snapshot = await readGitWorkspace(root, { dataDir });
    expect(snapshot.available).toBe(true);
    expect(snapshot.branch.length).toBeGreaterThan(0);
    expect(snapshot.files.map((file) => file.path)).toContain("Widget.tsx");
    expect(snapshot.files.map((file) => file.path)).not.toContain(".env");
    const committed = await commitGitWorkspace(root, "fix: update Widget.tsx", undefined, { dataDir });
    expect(committed.files).toEqual(["Widget.tsx"]);
    expect(committed.hash).toMatch(/^[0-9a-f]{4,40}$/i);
    expect(fs.readFileSync(path.join(root, ".env"), "utf8")).toBe("SECRET=1\n");
    expect(fs.existsSync(path.join(root, "hook-ran.txt"))).toBe(true);
    const listed = await git(["ls-files"]);
    expect(listed.stdout).toContain("Widget.tsx");
    expect(listed.stdout).not.toContain(".env");
  });
});

describe("git API", () => {
  it("shows the branch and commits only after confirmation", async () => {
    const bin = resolveWorkspaceBin("git");
    if (!bin) return;
    const { root, dataDir } = project();
    fs.writeFileSync(path.join(root, "Widget.tsx"), "export const Widget = () => null;\n");
    fs.writeFileSync(path.join(root, ".env"), "SECRET=1\n");
    const git = (args: string[]) => captureProcess(bin, guardGitArgs(args), root, 15_000);
    await git(["init"]);
    await git(["config", "user.email", "nova@example.com"]);
    await git(["config", "user.name", "NOVA"]);
    await git(["config", "commit.gpgsign", "false"]);
    server = createDesktopServer(token, {
      dataDir,
      codeCompleter: async () => "fix: update Widget.tsx\n",
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    const request = (route: string, method = "GET", body?: unknown) => fetch(`${origin}/${token}/api${route}`, method === "GET" ? {} : {
      method,
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    expect((await request("/code/git")).status).toBe(400);
    await request("/code/workspace", "POST", { root, confirmed: true });
    const status = await (await request("/code/git")).json() as { available: boolean; files: { path: string }[]; branch: string };
    expect(status.available).toBe(true);
    expect(status.branch.length).toBeGreaterThan(0);
    expect(status.files.map((file) => file.path)).toEqual(["Widget.tsx"]);
    expect((await request("/code/git/commit", "POST", { message: "fix: update Widget.tsx", confirmed: false })).status).toBe(400);
    const suggested = await (await request("/code/git/message", "POST", { confirmed: true })).json() as { message: string; source: string };
    expect(suggested).toEqual({ message: "fix: update Widget.tsx", source: "model" });
    const committed = await request("/code/git/commit", "POST", { message: suggested.message, confirmed: true });
    expect(committed.status).toBe(200);
    const body = await committed.json() as { files: string[]; hash: string };
    expect(body.files).toEqual(["Widget.tsx"]);
    expect(body.hash).toMatch(/^[0-9a-f]{4,40}$/i);
    expect(fs.readFileSync(path.join(root, ".env"), "utf8")).toBe("SECRET=1\n");
  });
});
