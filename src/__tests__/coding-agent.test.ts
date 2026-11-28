import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDesktopServer } from "../desktop-server.js";
import { runCodingAgent } from "../coding/agent-loop.js";
import { captureProcess, CodingCommandError, parseDevCommand, runWorkspaceCommand } from "../coding/terminal.js";
import { openWorkspace, readCodeFile, scanWorkspace, writeCodeFile } from "../coding/workspace.js";

const scratch: string[] = [];
let server: Server | undefined;
const token = "c".repeat(64);
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  vi.restoreAllMocks();
  for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-code-"));
  scratch.push(dir);
  return dir;
}

function project(): { root: string; dataDir: string } {
  const base = tempDir();
  const root = path.join(base, "project");
  const dataDir = path.join(base, "data");
  fs.mkdirSync(root);
  fs.mkdirSync(dataDir);
  return { root, dataDir };
}

describe("coding workspace", () => {
  it("lists source files and skips secrets, lockfiles, dependencies, and links", async () => {
    const { root, dataDir } = project();
    const outside = path.join(path.dirname(root), "outside");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "secret.txt"), "unchanged");
    fs.writeFileSync(path.join(root, "Widget.tsx"), "export const Widget = () => <div/>;\n");
    fs.writeFileSync(path.join(root, ".env"), "TOKEN=1\n");
    fs.mkdirSync(path.join(root, "node_modules"));
    fs.writeFileSync(path.join(root, "node_modules", "hidden.ts"), "export {}\n");
    fs.symlinkSync(outside, path.join(root, "linked"), "junction");
    const files = await scanWorkspace(root, "", dataDir);
    expect(files.map((file) => file.path)).toEqual(["Widget.tsx"]);
    await expect(readCodeFile(root, "linked/secret.txt", dataDir)).rejects.toThrow(/nicht verlassen|geschützt|nicht gelesen|Nur Quelldateien/);
    await expect(writeCodeFile(root, ".env", "TOKEN=2\n", dataDir)).rejects.toThrow(/geschützt/);
    expect(fs.readFileSync(path.join(outside, "secret.txt"), "utf8")).toBe("unchanged");
    expect(fs.readFileSync(path.join(root, ".env"), "utf8")).toBe("TOKEN=1\n");
  });

  it("refuses a workspace that contains or lives inside application data", async () => {
    const { root, dataDir } = project();
    await expect(openWorkspace(dataDir, dataDir)).rejects.toThrow(/Anwendungsdaten/);
    await expect(openWorkspace(path.parse(root).root, dataDir)).rejects.toThrow(/Wurzelverzeichnis/);
    await expect(writeCodeFile(root, "../secret.txt", "tamper", dataDir)).rejects.toThrow(/nicht verlassen/);
  });

  it("writes and reads a source file inside the workspace", async () => {
    const { root, dataDir } = project();
    const written = await writeCodeFile(root, "src/Widget.tsx", "export const Widget = () => null;\n", dataDir);
    expect(written.previous).toBeNull();
    expect(await readCodeFile(root, "src/Widget.tsx", dataDir)).toContain("Widget");
    const replaced = await writeCodeFile(root, "src/Widget.tsx", "export const Widget = () => <span>loading</span>;\n", dataDir);
    expect(replaced.previous).toContain("null");
  });
});

describe("workspace commands", () => {
  it("rejects shell syntax before any process starts", async () => {
    const { root, dataDir } = project();
    const launch = vi.fn();
    expect(() => parseDevCommand("pnpm test && whoami")).toThrow(CodingCommandError);
    await expect(runWorkspaceCommand(root, ["pnpm", "test;rm"], { dataDir, launch })).rejects.toBeInstanceOf(CodingCommandError);
    expect(launch).not.toHaveBeenCalled();
  });

  it("runs an allowed command in the workspace and captures its output", async () => {
    const { root, dataDir } = project();
    const launch = vi.fn().mockResolvedValue({ exitCode: 0, stdout: "clean", stderr: "", timedOut: false });
    const result = await runWorkspaceCommand(root, ["git", "status", "--short"], { dataDir, resolve: () => process.execPath, launch });
    expect(result).toMatchObject({ command: "git status --short", exitCode: 0, output: "clean" });
    expect(launch).toHaveBeenCalledWith(process.execPath, ["status", "--short"], fs.realpathSync(root));
    const captured = await captureProcess(process.execPath, ["-e", "process.stdout.write('pong')"], root, 5_000);
    expect(captured.stdout).toBe("pong");
    expect(captured.exitCode).toBe(0);
  });

  it("captures output from a Windows command script without a free-form shell", async () => {
    if (process.platform !== "win32") return;
    const { root } = project();
    const script = path.join(root, "echo-pong.cmd");
    fs.writeFileSync(script, "@echo off\r\necho pong\r\n");
    const captured = await captureProcess(script, [], root, 5_000);
    expect(captured.exitCode).toBe(0);
    expect(captured.stdout).toContain("pong");
  });

  it("stops a command that exceeds its time limit", async () => {
    const { root } = project();
    const captured = await captureProcess(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], root, 400);
    expect(captured.timedOut).toBe(true);
  });
});

describe("coding agent loop", () => {
  it("reads, edits, tests, and reports the change", async () => {
    const { root, dataDir } = project();
    fs.writeFileSync(path.join(root, "Widget.tsx"), "export const Widget = () => <div>Hi</div>;\n");
    const seen: string[] = [];
    const result = await runCodingAgent({
      task: "Füge in Komponente Widget einen Lade-Spinner ein",
      root,
      dataDir,
      complete: async (_system, user) => {
        seen.push(user);
        if (!user.includes("export const Widget")) return JSON.stringify({ action: "read", path: "Widget.tsx" });
        if (!user.includes("Geändert")) return JSON.stringify({ action: "edit", path: "Widget.tsx", content: "export const Widget = () => <span>loading</span>;\n" });
        if (!user.includes("beendet mit")) return JSON.stringify({ action: "test", script: "typecheck" });
        return JSON.stringify({ action: "finish", summary: "Lade-Spinner ergänzt." });
      },
      runCommand: async (_workspace, argv) => ({ command: argv.join(" "), exitCode: 0, stdout: "ok", stderr: "", output: "ok", timedOut: false }),
    });
    expect(result.finished).toBe(true);
    expect(result.summary).toBe("Lade-Spinner ergänzt.");
    expect(result.changes[0]).toMatchObject({ path: "Widget.tsx" });
    expect(result.changes[0]?.preview).toContain("loading");
    expect(result.tests[0]).toMatchObject({ command: "pnpm run typecheck", exitCode: 0 });
    expect(fs.readFileSync(path.join(root, "Widget.tsx"), "utf8")).toContain("loading");
    expect(seen[0]).toContain("Widget.tsx");
  });

  it("does not write outside the workspace when the model asks for it", async () => {
    const { root, dataDir } = project();
    const outside = path.join(path.dirname(root), "secret.txt");
    fs.writeFileSync(outside, "unchanged");
    fs.writeFileSync(path.join(root, "Widget.tsx"), "export {}\n");
    const result = await runCodingAgent({
      task: "Ändere nur Widget",
      root,
      dataDir,
      maxSteps: 3,
      complete: async (_system, user) => user.includes("Fehler")
        ? JSON.stringify({ action: "finish", summary: "Abgelehnt." })
        : JSON.stringify({ action: "edit", path: "../secret.txt", content: "tamper" }),
      runCommand: async () => { throw new Error("should not run"); },
    });
    expect(result.finished).toBe(true);
    expect(result.changes).toEqual([]);
    expect(fs.readFileSync(outside, "utf8")).toBe("unchanged");
  });
});

describe("code agent API", () => {
  async function launch(extras: { codeCompleter?: (system: string, user: string) => Promise<string>; runCommand?: typeof runWorkspaceCommand } = {}) {
    const { root, dataDir } = project();
    fs.writeFileSync(path.join(root, "Widget.tsx"), "export const Widget = () => <div/>;\n");
    fs.writeFileSync(path.join(root, ".env"), "SECRET=1\n");
    server = createDesktopServer(token, { dataDir, ...extras });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    const request = (route: string, method = "GET", body?: unknown) => fetch(`${origin}/${token}/api${route}`, method === "GET" ? {} : { method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    return { root, dataDir, origin, request };
  }

  it("stores a confirmed workspace, scans it, and refuses unconfirmed or unsafe commands", async () => {
    const runCommand = vi.fn();
    const { root, dataDir, request } = await launch({ runCommand });
    expect((await request("/code/workspace", "POST", { root, confirmed: false })).status).toBe(400);
    expect((await request("/code/workspace", "POST", { root: dataDir, confirmed: true })).status).toBe(400);
    expect((await request("/code/workspace", "POST", { root, confirmed: true })).status).toBe(200);
    const scan = await (await request("/code/scan")).json() as { files: { path: string }[] };
    expect(scan.files.map((file) => file.path)).toEqual(["Widget.tsx"]);
    expect((await request("/code/exec", "POST", { command: "pnpm test && whoami", confirmed: true })).status).toBe(400);
    expect(runCommand).not.toHaveBeenCalled();
    expect((await request("/code/exec", "POST", { command: "git status", confirmed: false })).status).toBe(400);
  });

  it("runs the plan-edit-test loop through the desktop API", async () => {
    const codeCompleter = vi.fn(async (_system: string, user: string) => {
      if (!user.includes("export const Widget")) return JSON.stringify({ action: "read", path: "Widget.tsx" });
      if (!user.includes("Geändert")) return JSON.stringify({ action: "edit", path: "Widget.tsx", content: "export const Widget = () => <span>loading</span>;\n" });
      if (!user.includes("beendet mit")) return JSON.stringify({ action: "test", script: "test" });
      return JSON.stringify({ action: "finish", summary: "Spinner eingefügt." });
    });
    const runCommand = vi.fn(async (_root: string, argv: string[]) => ({ command: argv.join(" "), exitCode: 0, stdout: "pass", stderr: "", output: "pass", timedOut: false }));
    const { root, request } = await launch({ codeCompleter, runCommand });
    expect((await request("/code/run", "POST", { task: "Spinner", confirmed: true })).status).toBe(400);
    await request("/code/workspace", "POST", { root, confirmed: true });
    const response = await request("/code/run", "POST", { task: "Füge einen Lade-Spinner ein", confirmed: true });
    expect(response.status).toBe(200);
    const body = await response.json() as { summary: string; finished: boolean; changes: { path: string }[]; tests: { command: string }[] };
    expect(body).toMatchObject({ summary: "Spinner eingefügt.", finished: true });
    expect(body.changes[0]?.path).toBe("Widget.tsx");
    expect(body.tests[0]?.command).toBe("pnpm test");
    expect(fs.readFileSync(path.join(root, "Widget.tsx"), "utf8")).toContain("loading");
    expect(fs.readFileSync(path.join(root, ".env"), "utf8")).toBe("SECRET=1\n");
  });
});
