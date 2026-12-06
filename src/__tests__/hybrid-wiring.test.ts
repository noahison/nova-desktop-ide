import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDesktopServer } from "../desktop-server.js";
import type { LocalProvider } from "../local-provider.js";
import type { WebSearchResult } from "../infrastructure/web/web-search.js";

const token = "e".repeat(64);
const dirs: string[] = [];
let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function launch(extras: { webSearch?: (query: string) => Promise<WebSearchResult>; providerFactory?: typeof import("../local-provider.js").createLocalOpenRouterProvider } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-hybrid-wire-"));
  dirs.push(dir);
  const dataDir = path.join(dir, "data");
  fs.mkdirSync(dataDir);
  server = createDesktopServer(token, { dataDir, ...extras });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const root = `${origin}/${token}/api`;
  const request = (route: string, method = "GET", body?: unknown) => fetch(root + route, method === "GET" ? {} : {
    method,
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  return { dir, request };
}

describe("hybrid UI contracts against the real desktop server", () => {
  it("rejects a monthly limit write and refreshes config with GET", async () => {
    const { request } = await launch();
    expect((await request("/config", "POST", { dailyLimitUsd: 5, monthlyLimitUsd: 25 })).status).toBe(400);
    const saved = await request("/config", "POST", { dailyLimitUsd: 4 });
    expect(saved.status).toBe(200);
    const config = await (await request("/config")).json() as { dailyLimitUsd: number };
    expect(config.dailyLimitUsd).toBe(4);
  });

  it("auto-titles a chat created without a name and does not call the model when web search has no hits", async () => {
    const complete = vi.fn().mockResolvedValue({ completion: { choices: [{ message: { content: "should-not-run" } }] }, estimatedMonthlySpendUsd: 0 });
    const providerFactory = vi.fn().mockImplementation(() => ({ model: "mock", complete, getMonthlyEstimate: () => 0 } as LocalProvider));
    const webSearch = vi.fn(async (): Promise<WebSearchResult> => ({ sources: [], context: "", error: "Keine Web-Ergebnisse.", hitCount: 0, provider: "duckduckgo-html" }));
    const { request } = await launch({ providerFactory: providerFactory as unknown as typeof import("../local-provider.js").createLocalOpenRouterProvider, webSearch });
    const created = await (await request("/chats", "POST", {})).json() as { id: string; name: string };
    expect(created.name.length).toBeGreaterThan(0);
    const answer = await (await request("/chat", "POST", { text: "Was kostet ein Plattenspieler heute", chatId: created.id, webSearch: true, automatic: true })).json() as { answer: string; sources: unknown[] };
    expect(answer.answer).toMatch(/Websuche konnte keine Ergebnisse abrufen/);
    expect(answer.sources).toEqual([]);
    expect(complete).not.toHaveBeenCalled();
    const chats = await (await request("/chats")).json() as { id: string; name: string }[];
    const named = chats.find((chat) => chat.id === created.id);
    expect(named?.name.split(/\s+/).length).toBeGreaterThanOrEqual(3);
    expect(named?.name).not.toBe(created.name);
  });

  it("writes a project file and returns a git diff for that path", async () => {
    const { dir, request } = await launch();
    const root = path.join(dir, "project");
    fs.mkdirSync(root);
    execFileSync("git", ["init"], { cwd: root });
    execFileSync("git", ["config", "user.email", "nova@example.com"], { cwd: root });
    execFileSync("git", ["config", "user.name", "Nova"], { cwd: root });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: { build: "node -e \"process.exit(0)\"" } }));
    fs.writeFileSync(path.join(root, "note.ts"), "eins\n");
    execFileSync("git", ["add", "note.ts"], { cwd: root });
    execFileSync("git", ["commit", "-m", "start"], { cwd: root });
    expect((await request("/code/workspace", "POST", { root, confirmed: true })).status).toBe(200);
    expect((await request("/code/file", "POST", { action: "write", path: "note.ts", content: "zwei\n", confirmed: true })).status).toBe(200);
    const read = await (await request("/code/file?path=note.ts")).json() as { content: string };
    expect(read.content).toBe("zwei\n");
    const diff = await (await request("/code/git/diff?path=note.ts")).json() as { path: string; diff: string };
    expect(diff.path).toBe("note.ts");
    expect(diff.diff).toContain("-eins");
    expect(diff.diff).toContain("+zwei");
    expect((await request("/code/plan", "POST", { command: "pnpm build" })).status).toBe(400);
    expect((await request("/code/plan", "POST", { command: "pnpm run build" })).status).toBe(200);
  });

  it("searches saved documents, not only agent memory", async () => {
    const { request } = await launch();
    expect((await request("/documents", "POST", { collection: "notes", title: "Plattenspieler", content: "Ortofon Nadel" })).status).toBe(200);
    const hits = await (await request("/documents?q=Ortofon")).json() as { title: string; content: string }[];
    expect(hits.some((hit) => hit.title === "Plattenspieler" && hit.content.includes("Ortofon"))).toBe(true);
  });
});
