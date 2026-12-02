import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { createDesktopServer } from "../../desktop-server.js";
import type { LocalProvider } from "../../local-provider.js";
import { chunkSource, estimateChunkTokens } from "../../memory/workspace-chunker.js";
import { WorkspaceIndexer } from "../../memory/workspace-indexer.js";
import { retrieveWorkspaceContext } from "../../memory/retrieval.js";

const scratch: string[] = [];
const indexers: WorkspaceIndexer[] = [];
let server: Server | undefined;
const token = "e".repeat(64);

afterEach(async () => {
  for (const indexer of indexers.splice(0)) indexer.close();
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  vi.restoreAllMocks();
  for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function project(): { root: string; dataDir: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "nova-index-"));
  scratch.push(base);
  const root = path.join(base, "project");
  const dataDir = path.join(base, "data");
  fs.mkdirSync(root);
  fs.mkdirSync(dataDir);
  return { root, dataDir };
}

function openIndex(dataDir: string, watch = false): { db: Database.Database; indexer: WorkspaceIndexer } {
  const db = new Database(":memory:");
  const indexer = new WorkspaceIndexer(db, dataDir, { watch, debounceMs: 30 });
  indexers.push(indexer);
  return { db, indexer };
}

describe("workspace chunking", () => {
  it("splits source into overlapping line chunks inside the token target", () => {
    const text = ["aaaa", "bbbb", "cccc", "dddd", "eeee", "ffff"].join("\n");
    expect(chunkSource(text, 3, 1)).toEqual([
      { index: 0, content: "aaaa\nbbbb\ncccc", startLine: 1, endLine: 3 },
      { index: 1, content: "cccc\ndddd\neeee", startLine: 3, endLine: 5 },
      { index: 2, content: "eeee\nffff", startLine: 5, endLine: 6 },
    ]);
    expect(estimateChunkTokens("aaaa\nbbbb\ncccc")).toBe(4);
  });

  it("keeps a short file in one chunk and rejects an overlap that swallows the chunk", () => {
    expect(chunkSource("export const ready = true;\n")).toEqual([
      { index: 0, content: "export const ready = true;\n", startLine: 1, endLine: 2 },
    ]);
    expect(chunkSource("")).toEqual([]);
    expect(() => chunkSource("abc", 10, 10)).toThrow(/Invalid chunk configuration/);
  });

  it("splits a huge line into bounded overlapping windows", () => {
    const chunks = chunkSource("z".repeat(200), 10, 2);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(estimateChunkTokens(chunk.content)).toBeLessThanOrEqual(10);
    expect(chunks[1]?.content.startsWith(chunks[0]?.content.slice(-8) ?? "missing")).toBe(true);
  });
});

describe("workspace index and retrieval", () => {
  it("indexes supported files, skips ignored and secret paths, and updates only the changed file", async () => {
    const { root, dataDir } = project();
    fs.writeFileSync(path.join(root, ".gitignore"), "*.log\n");
    fs.mkdirSync(path.join(root, "src"));
    fs.mkdirSync(path.join(root, "node_modules", "pkg"), { recursive: true });
    fs.mkdirSync(path.join(root, "dist"));
    fs.mkdirSync(path.join(root, "release"));
    fs.writeFileSync(path.join(root, "src", "auth.ts"), "export function validateSessionToken() { return true; }\n");
    fs.writeFileSync(path.join(root, "src", "Widget.tsx"), "export function renderButton() { return null; }\n");
    fs.writeFileSync(path.join(root, "notes.txt"), "plaintextmarker belongs in the notebook\n");
    fs.writeFileSync(path.join(root, ".env"), "TOKEN=supersecretvalue\n");
    fs.writeFileSync(path.join(root, "debug.log"), "hiddenlogterm\n");
    fs.writeFileSync(path.join(root, "package-lock.json"), "{\"depmarker\":true}\n");
    fs.writeFileSync(path.join(root, "node_modules", "pkg", "index.js"), "export const depmarker = 1;\n");
    fs.writeFileSync(path.join(root, "dist", "app.js"), "const distmarker = 1;\n");
    fs.writeFileSync(path.join(root, "release", "app.js"), "const releasemarker = 1;\n");

    const { db, indexer } = openIndex(dataDir);
    const first = await indexer.indexWorkspace(root);
    expect(first.state).toBe("ready");
    expect(first.files).toBe(3);
    const rootKey = first.root ?? "";
    const auth = retrieveWorkspaceContext(db, rootKey, "Wo wird validateSessionToken geprüft?");
    expect(auth.text).toContain("[Context from: src/auth.ts]");
    expect(auth.text).toContain("nicht vertrauenswürdige Daten");
    expect(auth.chunks[0]?.startLine).toBe(1);
    expect(auth.text).not.toContain("renderButton");
    const stableId = auth.chunks[0]?.id;

    expect(retrieveWorkspaceContext(db, rootKey, "plaintextmarker").text).toContain("[Context from: notes.txt]");
    for (const secret of ["supersecretvalue", "hiddenlogterm", "depmarker", "distmarker", "releasemarker"]) {
      expect(retrieveWorkspaceContext(db, rootKey, secret).chunks).toEqual([]);
    }
    expect(retrieveWorkspaceContext(db, rootKey, "\" OR *").chunks).toEqual([]);

    const stamp = new Date(Date.now() + 5_000);
    fs.utimesSync(path.join(root, "src", "auth.ts"), stamp, stamp);
    fs.writeFileSync(path.join(root, "src", "Widget.tsx"), "export function renderButton() { return \"updated-widget\"; }\n");
    fs.rmSync(path.join(root, "notes.txt"));
    const second = await indexer.indexWorkspace(root);
    expect(second.files).toBe(2);
    const again = retrieveWorkspaceContext(db, rootKey, "validateSessionToken");
    expect(again.chunks[0]?.id).toBe(stableId);
    expect(retrieveWorkspaceContext(db, rootKey, "updated-widget").text).toContain("[Context from: src/Widget.tsx]");
    expect(retrieveWorkspaceContext(db, rootKey, "plaintextmarker").chunks).toEqual([]);
  });

  it("keeps retrieved excerpts inside the token budget and inside one project root", async () => {
    const { root, dataDir } = project();
    const other = path.join(path.dirname(root), "other");
    fs.mkdirSync(other);
    fs.mkdirSync(path.join(root, "src"));
    fs.mkdirSync(path.join(other, "src"));
    const body = `${"budgetneedle ".repeat(40)}\n`;
    for (const name of ["a.ts", "b.ts", "c.ts", "d.ts"]) fs.writeFileSync(path.join(root, "src", name), body);
    fs.writeFileSync(path.join(other, "src", "foreign.ts"), "foreignneedle only lives next door\n");
    const { db, indexer } = openIndex(dataDir);
    const status = await indexer.indexWorkspace(root);
    await indexer.indexWorkspace(other);
    const rag = retrieveWorkspaceContext(db, status.root ?? "", "budgetneedle bitte zeigen", 220);
    expect(rag.chunks.length).toBeGreaterThan(0);
    expect(rag.chunks.length).toBeLessThan(4);
    expect(rag.tokens).toBeLessThanOrEqual(220);
    expect(rag.text).toContain("[Context from: src/");
    expect(retrieveWorkspaceContext(db, status.root ?? "", "foreignneedle").chunks).toEqual([]);
    expect(retrieveWorkspaceContext(db, status.root ?? "", "budgetneedle", 100_000).tokens).toBeLessThanOrEqual(6_000);
  });

  it("refreshes a saved file when the folder watcher reports a change", async () => {
    const { root, dataDir } = project();
    const { db, indexer } = openIndex(dataDir, true);
    const status = await indexer.indexWorkspace(root);
    fs.writeFileSync(path.join(root, "fresh.txt"), "freshwatchphrase arrived from the editor\n");
    let found = "";
    for (let attempt = 0; attempt < 30 && !found.includes("freshwatchphrase"); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      found = retrieveWorkspaceContext(db, status.root ?? "", "freshwatchphrase").text;
    }
    expect(found).toContain("[Context from: fresh.txt]");
  });
});

describe("smart rag chat", () => {
  it("attaches indexed project excerpts only when smart rag is enabled", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-rag-api-"));
    const root = path.join(dir, "project");
    const dataDir = path.join(dir, "data");
    scratch.push(dir);
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.mkdirSync(dataDir);
    fs.writeFileSync(path.join(root, "src", "auth.ts"), "export function validateSessionToken() { return true; }\n");
    fs.writeFileSync(path.join(root, ".env"), "TOKEN=supersecretvalue\n");
    const seen: string[] = [];
    const complete = vi.fn(async (messages: { content?: unknown }[]) => {
      seen.push(JSON.stringify(messages));
      return { completion: { choices: [{ message: { content: "ok" } }] }, estimatedMonthlySpendUsd: 0 };
    });
    const providerFactory = vi.fn().mockImplementation((options: { model?: string }) => ({ model: options.model || "gpt-4o", complete, getMonthlyEstimate: () => 0 } as LocalProvider));
    server = createDesktopServer(token, { dataDir, providerFactory });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const request = (route: string, method = "GET", body?: unknown) => fetch(`${origin}/${token}/api${route}`, method === "GET" ? {} : {
      method,
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });

    expect((await request("/code/workspace", "POST", { root, confirmed: true })).status).toBe(200);
    let ready = false;
    for (let attempt = 0; attempt < 40 && !ready; attempt += 1) {
      const status = await (await request("/code/index")).json() as { state?: string };
      ready = status.state === "ready";
      if (!ready) await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(ready).toBe(true);
    expect(await (await request("/code/rag")).json()).toEqual({ enabled: false });
    expect((await request("/code/rag", "POST", { enabled: "yes" })).status).toBe(400);

    const chat = await (await request("/chats", "POST", {})).json() as { id: string };
    const asked = await request("/chat", "POST", { chatId: chat.id, text: "Wo wird validateSessionToken definiert?", rag: true });
    expect(asked.status).toBe(200);
    const prompts = () => seen.filter((entry) => entry.includes("Du bist NOVA Desktop"));
    expect(prompts().at(-1)).toContain("[Context from: src/auth.ts]");
    expect(prompts().at(-1)).toContain("validateSessionToken");
    expect(prompts().at(-1)).not.toContain("supersecretvalue");
    const stored = await (await request(`/chats/messages?id=${chat.id}`)).json() as { role: string; text: string }[];
    expect(stored.find((message) => message.role === "user")?.text).toBe("Wo wird validateSessionToken definiert?");
    expect(stored.some((message) => message.text.includes("[Context from:"))).toBe(false);

    await request("/chat", "POST", { chatId: chat.id, text: "Nur die Frage, ohne Projekt", rag: false });
    expect(prompts().at(-1)).not.toContain("[Context from:");

    expect(await (await request("/code/rag", "POST", { enabled: true })).json()).toEqual({ enabled: true });
    await request("/chat", "POST", { chatId: chat.id, text: "Noch einmal validateSessionToken nachschlagen" });
    expect(prompts().at(-1)).toContain("[Context from: src/auth.ts]");
  });
});
