import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createDesktopServer } from "../desktop-server.js";
import { DesktopData, type SecretVault } from "../desktop-data.js";
import type { LocalProvider } from "../local-provider.js";
import { generateWorkflowFromPrompt, graphFromPlan, INCOMPLETE_WORKFLOW_MESSAGE, parseWorkflowPlan, WorkflowPlanError } from "../desktop-workflow-generator.js";

const plan = {
  title: "Tägliche KI-News",
  description: "Fasst neue KI-Meldungen lokal zusammen.",
  steps: [
    { taskType: "trigger", title: "Start", instruction: "" },
    { taskType: "llm", title: "Zusammenfassen", instruction: "Fasse {{body}} kurz zusammen", inputFrom: 0 },
    { taskType: "output", title: "Ergebnis", instruction: "nur lokal", inputFrom: 1 },
  ],
  schedule: { interval: "daily", dailyTime: "9:00", input: "KI-News", enabled: true },
};
const fenced = "```json\n" + JSON.stringify(plan) + "\n```\nBitte prüfen.";

describe("workflow plan converter", () => {
  it("reads fenced JSON, links steps and keeps the schedule disabled", () => {
    const parsed = parseWorkflowPlan(fenced);
    expect(parsed.schedule).toEqual({ interval: "daily", dailyTime: "09:00", input: "KI-News", enabled: false });
    const graph = graphFromPlan(parsed, "gpt-4o");
    expect(graph.nodes.map(node => node.kind)).toEqual(["trigger", "llm", "output"]);
    expect(graph.edges).toEqual([{ source: "s0", target: "s1" }, { source: "s1", target: "s2" }]);
    expect(graph.nodes[1]?.config).toMatchObject({ model: "gpt-4o", prompt: "Fasse {{body}} kurz zusammen" });
    expect(graph.nodes[2]?.config).toEqual({ channel: "local" });
  });

  it("rejects incomplete answers and does not call the model for an empty description", async () => {
    expect(() => parseWorkflowPlan("kein objekt")).toThrow(INCOMPLETE_WORKFLOW_MESSAGE);
    expect(() => parseWorkflowPlan("{\"title\":\"Nur Titel\"}")).toThrow(WorkflowPlanError);
    const complete = vi.fn();
    await expect(generateWorkflowFromPrompt("kurz", "gpt-4o", complete)).rejects.toThrow(/kurzen Text/);
    expect(complete).not.toHaveBeenCalled();
    complete.mockResolvedValue("");
    await expect(generateWorkflowFromPrompt("Fasse mir täglich KI-News zusammen", "gpt-4o", complete)).rejects.toThrow(INCOMPLETE_WORKFLOW_MESSAGE);
  });
});

const testKey = randomBytes(32);
const vault: SecretVault = {
  async available() { return true; },
  async encrypt(value) { const iv = randomBytes(12); const cipher = createCipheriv("aes-256-gcm", testKey, iv); const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]); return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64"); },
  async decrypt(value) { const bytes = Buffer.from(value, "base64"); const cipher = createDecipheriv("aes-256-gcm", testKey, bytes.subarray(0, 12)); cipher.setAuthTag(bytes.subarray(12, 28)); return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8"); },
};
const dirs: string[] = [];
let server: Server | undefined;
const token = "e".repeat(64);
const oldEnv = { ...process.env };
afterEach(async () => { if (server) await new Promise<void>(resolve => server!.close(() => resolve())); server = undefined; process.env = { ...oldEnv }; for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

async function launch(providerFactory?: typeof import("../local-provider.js").createLocalOpenRouterProvider) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-workflow-generator-"));
  dirs.push(dir);
  delete process.env.OPENAI_API_KEY; delete process.env.OPENAI_BASE_URL; delete process.env.OPENAI_MODEL;
  server = createDesktopServer(token, { dataDir: dir, vault, ...(providerFactory ? { providerFactory } : {}) });
  await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (route: string, method = "GET", body?: unknown) => fetch(`${origin}/${token}/api${route}`, method === "GET" ? {} : { method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  return { dir, request };
}

describe("workflow generation API", () => {
  it("stores the generated chain and a disabled schedule without starting a run", async () => {
    const complete = vi.fn().mockResolvedValue({ completion: { choices: [{ message: { content: fenced } }] }, estimatedMonthlySpendUsd: 0 });
    const factory = vi.fn().mockImplementation(() => ({ model: "gpt-4o", complete, getMonthlyEstimate: () => 0 } as LocalProvider));
    const { dir, request } = await launch(factory as unknown as typeof import("../local-provider.js").createLocalOpenRouterProvider);
    const response = await request("/workflows/generate", "POST", { prompt: "Fasse mir täglich KI-News zusammen" });
    expect(response.status).toBe(200);
    const saved = await response.json() as { id: string; executed: boolean; schedule: { scheduleEnabled: boolean; scheduleInterval: string } | null };
    expect(saved.executed).toBe(false);
    expect(saved.schedule).toMatchObject({ scheduleEnabled: false, scheduleInterval: "daily" });
    expect(complete).toHaveBeenCalledTimes(1);
    const schedule = await (await request("/workflows/schedule")).json() as { schedules: { scheduleEnabled: boolean }[] };
    expect(schedule.schedules[0]?.scheduleEnabled).toBe(false);
    const status = await (await request("/status")).json() as { autonomousAvailable: boolean; heartbeatAvailable: boolean; selfModificationAvailable: boolean };
    expect(status).toMatchObject({ autonomousAvailable: false, heartbeatAvailable: false, selfModificationAvailable: false });
    expect((await request("/workflows/run?id=missing")).status).toBe(404);
    await new Promise<void>(resolve => server!.close(() => resolve())); server = undefined;
    const reopened = new DesktopData(dir, vault);
    try {
      const stored = reopened.workflows()[0] as { id: string; name: string; graph: { nodes: { kind: string }[]; edges: unknown[] } };
      expect(stored).toMatchObject({ id: saved.id, name: "Tägliche KI-News" });
      expect(stored.graph.nodes.map(node => node.kind)).toEqual(["trigger", "llm", "output"]);
      expect(stored.graph.edges).toHaveLength(2);
    } finally { reopened.close(); }
  });

  it("returns a fallback for an incomplete model answer and does not save a workflow", async () => {
    const complete = vi.fn().mockResolvedValue({ completion: { choices: [{ message: { content: "Ich kann das nicht als JSON liefern." } }] }, estimatedMonthlySpendUsd: 0 });
    const factory = vi.fn().mockImplementation(() => ({ model: "gpt-4o", complete, getMonthlyEstimate: () => 0 } as LocalProvider));
    const { dir, request } = await launch(factory as unknown as typeof import("../local-provider.js").createLocalOpenRouterProvider);
    const response = await request("/workflows/generate", "POST", { prompt: "Prüfe regelmäßig neue Dateien im Ordner" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: INCOMPLETE_WORKFLOW_MESSAGE });
    const reopened = new DesktopData(dir, vault);
    try { expect(reopened.workflows()).toEqual([]); } finally { reopened.close(); }
  });

  it("reports a missing key without calling a provider", async () => {
    const { request } = await launch();
    const response = await request("/workflows/generate", "POST", { prompt: "Fasse mir täglich KI-News zusammen" });
    expect(response.status).toBe(400);
    expect((await response.json() as { error: string }).error).toMatch(/Kein API-Schlüssel/);
  });
});
