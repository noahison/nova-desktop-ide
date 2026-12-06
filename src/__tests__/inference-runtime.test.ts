import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  InferenceSessionGate,
  LOCAL_MODEL_CATALOG,
  cpuSupportsAvx2,
  localModelOptions,
  nominalGpuLayers,
  recommendGpuLayers,
  resolveLocalSelection,
  refuseCrossModeFailover,
  resumeOffset,
  selectLocalModel,
  type HardwareProfile,
  type LocalModelSpec,
} from "../core/inference-runtime.js";
import { downloadModel } from "../infrastructure/inference/model-download.js";
import type { HardwareProbeDeps } from "../infrastructure/inference/hardware-probe.js";
import { createDesktopServer } from "../desktop-server.js";
import { DesktopData, type SecretVault } from "../desktop-data.js";
import type { LocalProvider } from "../local-provider.js";

const GB = 1024 ** 3;
const testKey = randomBytes(32);
const vault: SecretVault = {
  async available() { return true; },
  async encrypt(value) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", testKey, iv);
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
  },
  async decrypt(value) {
    const bytes = Buffer.from(value, "base64");
    const decipher = createDecipheriv("aes-256-gcm", testKey, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  },
};

const comfortable: HardwareProfile = {
  ramBytes: 32 * GB,
  vramBytes: null,
  cpuCores: 8,
  avx2: true,
  arch: "x64",
  freeDiskBytes: 40 * GB,
  instructionProbe: "ok",
};

describe("local model selection", () => {
  it("picks a tool-capable quant that fits the machine and refuses everything else", () => {
    expect(LOCAL_MODEL_CATALOG.every((model) => model.supportsTools)).toBe(true);
    expect(selectLocalModel(comfortable, LOCAL_MODEL_CATALOG).model?.id).toBe("qwen2.5-7b-instruct");
    expect(selectLocalModel({ ...comfortable, ramBytes: 8 * GB, cpuCores: 4 }, LOCAL_MODEL_CATALOG).model?.id).toBe("qwen2.5-3b-instruct");
    expect(selectLocalModel({ ...comfortable, ramBytes: 8 * GB, cpuCores: 4, vramBytes: 8 * GB }, LOCAL_MODEL_CATALOG).model?.id).toBe("qwen2.5-7b-instruct");
    expect(selectLocalModel({ ...comfortable, freeDiskBytes: GB }, LOCAL_MODEL_CATALOG).reason).toBe("insufficient_disk");
    expect(selectLocalModel({ ...comfortable, ramBytes: 2 * GB, cpuCores: 2 }, LOCAL_MODEL_CATALOG).reason).toBe("insufficient_ram");
    expect(selectLocalModel({ ...comfortable, avx2: false, arch: "ia32", vramBytes: null }, LOCAL_MODEL_CATALOG).reason).toBe("missing_avx2");
    expect(selectLocalModel(comfortable, [{ ...LOCAL_MODEL_CATALOG[0]!, supportsTools: false }]).reason).toBe("no_tool_model");
    expect(cpuSupportsAvx2("sse avx avx2 fma")).toBe(true);
    const sevenB = LOCAL_MODEL_CATALOG[1]!.bytes;
    const threeB = LOCAL_MODEL_CATALOG[0]!.bytes;
    expect(nominalGpuLayers(sevenB)).toBe(33);
    expect(nominalGpuLayers(threeB)).toBe(36);
    expect(recommendGpuLayers({ backend: "cuda", vramBytes: 8 * GB, modelBytes: sevenB })).toBe(999);
    expect(recommendGpuLayers({ backend: "cuda", vramBytes: GB, modelBytes: sevenB })).toBe(0);
    expect(recommendGpuLayers({ backend: "cuda", vramBytes: 2 * GB, modelBytes: sevenB })).toBe(14);
    expect(recommendGpuLayers({ backend: "cuda", vramBytes: 8 * GB, modelBytes: sevenB, preference: "off" })).toBe(0);
    expect(recommendGpuLayers({ backend: "none", vramBytes: null, modelBytes: sevenB, preference: "gpu" })).toBe(0);
    expect(recommendGpuLayers({ backend: "none", vramBytes: 8 * GB, modelBytes: sevenB, preference: "gpu" })).toBe(999);
    expect(recommendGpuLayers({ backend: "cuda", vramBytes: GB, modelBytes: sevenB, preference: "gpu" })).toBe(999);
    expect(resolveLocalSelection(comfortable, LOCAL_MODEL_CATALOG, "qwen2.5-3b-instruct").model?.id).toBe("qwen2.5-3b-instruct");
    expect(resolveLocalSelection({ ...comfortable, ramBytes: 8 * GB, cpuCores: 4, vramBytes: null }, LOCAL_MODEL_CATALOG, "qwen2.5-7b-instruct").model).toBeNull();
    const options = localModelOptions({ ...comfortable, ramBytes: 8 * GB, cpuCores: 4, vramBytes: null }, LOCAL_MODEL_CATALOG);
    expect(options.find((model) => model.id === "qwen2.5-7b-instruct")?.fits).toBe(false);
    expect(options.find((model) => model.id === "qwen2.5-3b-instruct")).toMatchObject({ fits: true, recommended: true });
    expect(recommendGpuLayers({ backend: "metal", vramBytes: null, ramBytes: 16 * GB, modelBytes: sevenB })).toBe(999);
    expect(recommendGpuLayers({ backend: "metal", vramBytes: null, ramBytes: 4 * GB, modelBytes: sevenB })).toBe(28);
    expect(recommendGpuLayers({ backend: "cuda", vramBytes: 8 * GB, modelBytes: threeB })).toBe(999);
    expect(cpuSupportsAvx2("sse avx fma")).toBe(false);
    expect(resumeOffset(0, 10)).toBe("restart");
    expect(resumeOffset(4, 10)).toBe("append");
    expect(resumeOffset(10, 10)).toBe("verify");
    expect(resumeOffset(11, 10)).toBe("restart");
  });

  it("keeps a running session on its mode and forbids a silent failover", () => {
    const gate = new InferenceSessionGate();
    const release = gate.acquire("local");
    expect(() => gate.acquire("byok")).toThrow(/Anbieter/);
    release();
    const again = gate.acquire("byok");
    again();
    expect(gate.active).toBe(false);
    expect(() => refuseCrossModeFailover("local", "byok")).toThrow(/anderen Anbieter/);
    expect(() => refuseCrossModeFailover("byok", "byok")).not.toThrow();
  });
});

describe("model download", () => {
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

  function specFor(bytes: Buffer, sha256 = createHash("sha256").update(bytes).digest("hex")): LocalModelSpec {
    return {
      id: "tiny-tool",
      label: "Tiny",
      fileName: "tiny.gguf",
      url: "http://127.0.0.1/tiny.gguf",
      bytes: bytes.length,
      sha256,
      supportsTools: true,
      contextTokens: 512,
      minRamBytes: 1,
      minVramBytes: null,
      minCpuCores: 1,
    };
  }

  it("resumes after a dropped connection and deletes a bad checksum", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-model-"));
    dirs.push(dir);
    const payload = Buffer.from("nova-local-model");
    const spec = specFor(payload);
    let attempt = 0;
    const fetchImpl: typeof fetch = async (_url, init) => {
      attempt += 1;
      if (attempt === 1) {
        let sent = false;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (!sent) {
              sent = true;
              controller.enqueue(payload.subarray(0, 4));
              return;
            }
            controller.error(new Error("reset"));
          },
        });
        return new Response(stream, { status: 200 });
      }
      const range = new Headers(init?.headers).get("range");
      expect(range).toBe("bytes=4-");
      return new Response(new Uint8Array(payload.subarray(4)), { status: 206 });
    };
    await expect(downloadModel(dir, spec, { fetch: fetchImpl })).rejects.toMatchObject({ code: "download_failed" });
    expect(fs.statSync(path.join(dir, "tiny.gguf.partial")).size).toBe(4);
    const file = await downloadModel(dir, spec, { fetch: fetchImpl });
    expect(fs.readFileSync(file).equals(payload)).toBe(true);
    expect(fs.readFileSync(`${file}.verified`, "utf8")).toContain(spec.sha256);

    const badDir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-model-bad-"));
    dirs.push(badDir);
    const bad = specFor(payload, "ab".repeat(32));
    await expect(downloadModel(badDir, bad, { fetch: async () => new Response(new Uint8Array(payload), { status: 200 }) })).rejects.toMatchObject({ code: "checksum_mismatch" });
    expect(fs.existsSync(path.join(badDir, "tiny.gguf"))).toBe(false);
    expect(fs.existsSync(path.join(badDir, "tiny.gguf.partial"))).toBe(false);
  });
});

describe("desktop inference modes", () => {
  const dirs: string[] = [];
  let server: Server | undefined;
  const token = "e".repeat(64);
  const probe: HardwareProbeDeps = {
    totalMem: () => 32 * GB,
    cpuCores: () => 8,
    arch: "x64",
    freeDiskBytes: () => 40 * GB,
    readCpuFlags: async () => ({ text: "avx2", available: true }),
    readVramBytes: async () => null,
  };

  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  async function launch(providerFactory?: typeof import("../local-provider.js").createLocalOpenRouterProvider) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-inference-"));
    const models = fs.mkdtempSync(path.join(os.tmpdir(), "nova-models-"));
    dirs.push(dir, models);
    server = createDesktopServer(token, {
      dataDir: dir,
      vault,
      modelsDir: models,
      modelCatalog: [],
      hardwareProbe: probe,
      detectOllama: async () => false,
      modelFetch: async () => { throw new Error("network disabled"); },
      ...(providerFactory ? { providerFactory } : {}),
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    const root = `${origin}/${token}/api`;
    const request = (route: string, method = "GET", body?: unknown) => fetch(`${root}${route}`, method === "GET" ? {} : { method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    return { dir, request };
  }

  it("refuses a mode switch during a running provider call", async () => {
    let finish = () => {};
    const complete = vi.fn().mockImplementation(() => new Promise((resolve) => { finish = () => resolve({ completion: { choices: [{ message: { content: "ok" } }] }, estimatedMonthlySpendUsd: 0 }); }));
    const factory = vi.fn().mockImplementation(() => ({ model: "gpt-4o", getMonthlyEstimate: () => 0, complete } as LocalProvider));
    const { request } = await launch(factory as unknown as typeof import("../local-provider.js").createLocalOpenRouterProvider);
    const pending = request("/chat", "POST", { text: "Hallo" });
    await vi.waitFor(() => expect(complete).toHaveBeenCalled());
    const blocked = await request("/inference/mode", "POST", { mode: "local" });
    expect(blocked.status).toBe(409);
    expect((await request("/inference/gpu", "POST", { preference: "off" })).status).toBe(409);
    expect(await blocked.json()).toMatchObject({ code: "session_locked" });
    finish();
    expect((await pending).status).toBe(200);
    expect((await request("/inference/mode", "POST", { mode: "local" })).status).toBe(200);
    expect((await request("/inference/mode", "POST", { mode: "byok" })).status).toBe(200);
  });

  it("keeps a GPU layer choice across mode changes and ignores it without an accelerator", async () => {
    const { request } = await launch();
    const first = await (await request("/inference")).json() as { gpu: { backend: string; preference: string; layers: number; capacity: number } };
    expect(first.gpu).toEqual({ backend: "none", preference: "auto", layers: 0, capacity: 0 });
    expect((await request("/inference/gpu", "POST", { preference: 33 })).status).toBe(400);
    expect((await request("/inference/gpu", "POST", { preference: "gpu" })).status).toBe(200);
    expect((await request("/inference/gpu", "POST", { preference: "max" })).status).toBe(400);
    expect((await request("/inference/mode", "POST", { mode: "local" })).status).toBe(200);
    const kept = await (await request("/inference")).json() as { gpu: { preference: string; layers: number; backend: string } };
    expect(kept.gpu).toMatchObject({ backend: "none", preference: "gpu", layers: 0 });
    expect((await request("/inference/gpu", "POST", { preference: "off" })).status).toBe(200);
    const off = await (await request("/inference")).json() as { gpu: { preference: string; layers: number } };
    expect(off.gpu).toMatchObject({ preference: "off", layers: 0 });
  });

  it("stores a BYOK key only through the vault and never falls back from a local failure", async () => {
    const secret = "plain-key-marker-zz-991";
    const factory = vi.fn().mockImplementation((options: { apiKey?: string; baseURL?: string; model?: string }) => ({
      model: options.model || "gpt-4o",
      getMonthlyEstimate: () => 0,
      complete: vi.fn().mockResolvedValue({ completion: { choices: [{ message: { content: "ok" } }] }, estimatedMonthlySpendUsd: 0 }),
    } as LocalProvider));
    const { dir, request } = await launch(factory as unknown as typeof import("../local-provider.js").createLocalOpenRouterProvider);
    expect((await request("/inference/byok", "POST", { provider: "anthropic", apiKey: secret })).status).toBe(200);
    await request("/agents");
    const configText = fs.readFileSync(path.join(dir, "desktop-config.json"), "utf8");
    const databaseText = fs.existsSync(path.join(dir, "state.db")) ? fs.readFileSync(path.join(dir, "state.db")).toString("utf8") : "";
    expect(configText).not.toContain(secret);
    expect(configText).toContain("encryptedApiKey");
    expect(databaseText).not.toContain(secret);
    const logs = JSON.stringify(await (await request("/logs")).json());
    const snapshot = JSON.stringify(await (await request("/inference")).json());
    expect(logs).not.toContain(secret);
    expect(snapshot).not.toContain(secret);
    expect(snapshot).toContain("anthropic");

    const reopened = new DesktopData(dir, vault);
    try {
      expect((await reopened.providerConfig()).apiKey).toBe(secret);
      expect((await reopened.providerConfig()).baseURL).toBe("https://api.anthropic.com/v1");
    } finally { reopened.close(); }

    expect((await request("/inference/mode", "POST", { mode: "local" })).status).toBe(200);
    const local = await request("/chat", "POST", { text: "Lokal" });
    const localBody = await local.json() as { error?: string; code?: string };
    expect(local.status).toBe(500);
    expect(localBody.code).toBe("no_tool_model");
    expect(localBody.error).not.toContain(secret);
    expect(factory).not.toHaveBeenCalled();

    expect((await request("/inference/mode", "POST", { mode: "byok" })).status).toBe(200);
    expect((await request("/chat", "POST", { text: "Cloud" })).status).toBe(200);
    expect(factory).toHaveBeenCalledTimes(1);
    const options = factory.mock.calls[0]?.[0] as { apiKey?: string; baseURL?: string };
    expect(options.baseURL).toBe("https://api.anthropic.com/v1");
    expect(options.apiKey).toBe(secret);
    expect(options.baseURL).not.toContain("127.0.0.1");
  });
});
