import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import Database from "better-sqlite3";
import { APIError } from "openai";
import { LocalBudgetError } from "../core/budget.js";
import { createDesktopServer } from "../desktop-server.js";
import { classifyWhisperExit, createLocalTranscriber, inspectWhisperSetup, UnconfiguredLocalTranscriber, WhisperCppTranscriber } from "../desktop-dictation.js";
import type { SecretVault } from "../desktop-data.js";
import { RouteTable } from "../desktop/router.js";
import { readJsonObject } from "../infrastructure/http/json-body.js";
import { describeProviderError, redactProviderText } from "../infrastructure/llm/provider-errors.js";
import { ensureSchema } from "../infrastructure/persistence/sqlite-schema.js";
import type { LocalProvider } from "../local-provider.js";

const dirs: string[] = [];
const servers: http.Server[] = [];
const tempDir = (prefix: string) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); dirs.push(dir); return dir; };
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function listen(server: http.Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("JSON body reader", () => {
  async function post(limit: number, body: string) {
    const origin = await listen(http.createServer((req, res) => {
      readJsonObject(req, limit)
        .then((value) => res.writeHead(200).end(JSON.stringify(value)))
        .catch((error: { status: number; message: string }) => res.writeHead(error.status).end(error.message));
    }));
    const response = await fetch(origin, { method: "POST", body });
    return { status: response.status, text: await response.text() };
  }

  it("parses objects including multi-byte characters", async () => {
    expect(await post(1000, JSON.stringify({ text: "Grüße – 🎙️" }))).toEqual({ status: 200, text: JSON.stringify({ text: "Grüße – 🎙️" }) });
  });

  it("delivers 413 for oversized bodies and 400 for non-objects", async () => {
    expect(await post(10, JSON.stringify({ text: "x".repeat(100) }))).toEqual({ status: 413, text: "Anfrage zu groß." });
    expect((await post(1000, "[1,2]")).status).toBe(400);
    expect((await post(1000, "{broken")).status).toBe(400);
  });
});

describe("route table", () => {
  it("rejects duplicate routes and unknown methods", () => {
    const handle = () => null;
    expect(() => new RouteTable([{ method: "GET", path: "/a", handle }, { method: "GET", path: "/a", handle }])).toThrow("Duplicate desktop route");
    const table = new RouteTable([{ method: "GET", path: "/a", handle }]);
    expect(table.find("GET", "/a")).toBeDefined();
    expect(table.find("PUT", "/a")).toBeUndefined();
  });
});

describe("schema initialisation", () => {
  it("runs DDL once per connection", () => {
    const db = new Database(":memory:");
    const exec = vi.spyOn(db, "exec");
    for (let index = 0; index < 3; index += 1) ensureSchema(db, "test", "CREATE TABLE IF NOT EXISTS t (id INTEGER)");
    expect(exec).toHaveBeenCalledTimes(1);
    db.close();
  });
});

describe("provider error mapping", () => {
  it("names the exact budget reason", () => {
    expect(describeProviderError(new LocalBudgetError("daily_limit", "x"))).toMatchObject({ code: "budget_error", reason: "daily_limit", message: expect.stringContaining("Tageslimit") });
    expect(describeProviderError(new LocalBudgetError("ledger_invalid", "x"))).toMatchObject({ reason: "ledger_invalid", message: expect.stringContaining("Kostenprotokoll") });
  });

  it("never leaks secrets from provider messages", () => {
    const secret = "my-very-secret-key";
    const problem = describeProviderError(new APIError(401, { message: `bad key ${secret} Bearer abc sk-1234567890abcdef` }, undefined, undefined), secret);
    expect(problem.code).toBe("provider_error");
    expect(problem.message).not.toContain(secret);
    expect(problem.message).not.toContain("sk-1234567890");
    expect(redactProviderText("a\u0000b")).toBe("a b");
  });
});

describe("local whisper diagnostics", () => {
  const binary = process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli";

  it("explains partial installations and stays silent when nothing is installed", () => {
    const empty = tempDir("nova-whisper-empty-");
    expect(inspectWhisperSetup({}, empty, fs.existsSync)).toEqual({ paths: null });
    const onlyBinary = tempDir("nova-whisper-bin-");
    fs.writeFileSync(path.join(onlyBinary, binary), "");
    expect(inspectWhisperSetup({}, onlyBinary, fs.existsSync)).toEqual({ paths: null, issue: "missing_model" });
    const onlyModel = tempDir("nova-whisper-model-");
    fs.writeFileSync(path.join(onlyModel, "ggml-tiny.bin"), "");
    expect(inspectWhisperSetup({}, onlyModel, fs.existsSync)).toEqual({ paths: null, issue: "missing_binary" });
    expect(inspectWhisperSetup({ AUTOMATON_WHISPER_BIN: path.join(onlyBinary, binary) }, empty, fs.existsSync)).toEqual({ paths: null, issue: "invalid_override" });
    expect(new UnconfiguredLocalTranscriber("missing_model").describe()).toMatchObject({ ready: false, issue: "missing_model", reason: expect.stringContaining("Modelldatei") });
    expect(createLocalTranscriber({ env: {}, modelDir: onlyBinary, exists: fs.existsSync, run: async () => "" }).describe()).toMatchObject({ issue: "missing_model" });
  });

  it("detects files removed after start without spawning whisper", async () => {
    const dir = tempDir("nova-whisper-removed-");
    const bin = path.join(dir, binary), model = path.join(dir, "ggml-tiny.bin");
    fs.writeFileSync(bin, ""); fs.writeFileSync(model, "");
    const run = vi.fn(async () => "Text");
    const engine = new WhisperCppTranscriber({ bin, model }, run, fs.existsSync);
    expect(engine.available()).toBe(true);
    fs.rmSync(model);
    expect(engine.available()).toBe(false);
    expect(engine.describe()).toMatchObject({ ready: false, issue: "removed" });
    await expect(engine.transcribe({ audioBase64: Buffer.alloc(4).toString("base64"), sampleRate: 16000 })).rejects.toMatchObject({ code: "not_configured" });
    expect(run).not.toHaveBeenCalled();
  });

  it("classifies whisper.cpp failures", () => {
    expect(classifyWhisperExit("whisper_init_from_file: failed to load model", false)).toMatchObject({ code: "model_invalid" });
    expect(classifyWhisperExit("", true).message).toContain("zu lang");
    expect(classifyWhisperExit("segfault", false)).toMatchObject({ code: "transcription_failed" });
    expect(classifyWhisperExit("The specified module could not be found: VCOMP140.DLL", false).message).toMatch(/Bibliothek|ggml|VCOMP|MSVC/i);
    expect(classifyWhisperExit("", false, -1073741515).message).toMatch(/Bibliothek|ggml|VCOMP|MSVC/i);
  });
});

describe("desktop API error boundary", () => {
  const token = "e".repeat(64);
  const vault: SecretVault = { available: async () => true, encrypt: async (value) => Buffer.from(value).toString("base64"), decrypt: async (value) => Buffer.from(value, "base64").toString("utf8") };

  let dataDir = "";
  async function launch(providerFactory?: () => LocalProvider) {
    delete process.env.OPENAI_API_KEY; delete process.env.OPENAI_MODEL; delete process.env.OPENAI_BASE_URL;
    dataDir = tempDir("nova-boundary-");
    const server = createDesktopServer(token, { dataDir, vault, ...(providerFactory ? { providerFactory } : {}) });
    const origin = await listen(server);
    return (route: string, method = "GET", body?: unknown) => fetch(`${origin}/${token}/api${route}`, method === "GET" ? {} : { method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  }

  it("reports the precise budget reason for chat requests", async () => {
    const complete = vi.fn().mockRejectedValue(new LocalBudgetError("daily_limit", "Local estimated usage limit reached ($1.00 per day); no provider request was sent."));
    const request = await launch(() => ({ model: "gpt-4o", complete, getMonthlyEstimate: () => 0 }));
    const response = await request("/chat", "POST", { text: "Hallo" });
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ code: "budget_error", reason: "daily_limit", error: expect.stringContaining("Tageslimit") });
  });

  it("explains invalid settings instead of a generic failure", async () => {
    const request = await launch();
    const daily = await request("/config", "POST", { dailyLimitUsd: 0 });
    expect(daily.status).toBe(400);
    expect((await daily.json()).error).toContain("Tageslimit");
    const endpoint = await request("/config", "POST", { baseURL: "http://example.com/v1" });
    expect((await endpoint.json()).error).toContain("HTTPS");
    const prices = await request("/config", "POST", { inputPriceUsdPerMillion: 1, outputPriceUsdPerMillion: null });
    expect((await prices.json()).error).toContain("beide Preise");
  });

  it("exposes the budget state in the status", async () => {
    const request = await launch();
    expect(await (await request("/status")).json()).toMatchObject({ budgetState: "ok", monthlyLimitUsd: 5, dailyLimitUsd: null });
  });

  it("turns a corrupted cost ledger into a precise error and keeps serving", async () => {
    const request = await launch();
    fs.writeFileSync(path.join(dataDir, "openai-local-budget.json"), "{not json");
    const broken = await request("/status");
    expect(broken.status).toBe(500);
    expect(await broken.json()).toMatchObject({ code: "budget_error", reason: "ledger_invalid" });
    expect((await request("/mode")).status).toBe(200);
    fs.rmSync(path.join(dataDir, "openai-local-budget.json"));
    expect((await request("/status")).status).toBe(200);
  });
});
