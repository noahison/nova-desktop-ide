import { createHash } from "node:crypto";
import fs from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contextFillPercent, downloadSpeed, memoryPercent, processCpuPercent, tokensPerSecond } from "../core/inference-metrics.js";
import { createDesktopServer } from "../desktop-server.js";
import { appleGpuLabel, parseNvidiaQuery, probeHardware, type HardwareProbeDeps } from "../infrastructure/inference/hardware-probe.js";
import type { LocalModelSpec } from "../core/inference-runtime.js";
import type { LocalProvider } from "../local-provider.js";

describe("local runtime meters", () => {
  it("computes download speed, process CPU and context fill", () => {
    expect(downloadSpeed([{ at: 0, bytes: 0 }])).toEqual({ bytesPerSecond: 0, megabytesPerSecond: 0, megabitsPerSecond: 0 });
    const rate = downloadSpeed([{ at: 0, bytes: 0 }, { at: 1000, bytes: 1_000_000 }]);
    expect(rate.bytesPerSecond).toBe(1_000_000);
    expect(rate.megabitsPerSecond).toBeCloseTo(8);
    expect(rate.megabytesPerSecond).toBeCloseTo(1_000_000 / (1024 * 1024));
    expect(processCpuPercent(0.5, 1, 4)).toBeCloseTo(12.5);
    expect(processCpuPercent(8, 1, 4)).toBe(100);
    expect(processCpuPercent(-1, 1, 4)).toBeNull();
    expect(tokensPerSecond(20, 500)).toBe(40);
    expect(contextFillPercent(2048, 8192)).toBe(25);
    expect(contextFillPercent(9000, 8192)).toBe(100);
    expect(contextFillPercent(0, 8192)).toBe(0);
    expect(memoryPercent(null, 100)).toBeNull();
    expect(memoryPercent(50, null)).toBeNull();
    expect(memoryPercent(50, 0)).toBeNull();
    expect(memoryPercent(8 * 1024 ** 3, 16 * 1024 ** 3)).toBe(50);
    expect(memoryPercent(20, 10)).toBe(100);
  });

  it("maps cpu flags, memory and labels without inventing a missing probe", async () => {
    const present = await probeHardware("/models", {
      totalMem: () => 16 * 1024 ** 3,
      cpuCores: () => 8,
      arch: "x64",
      freeDiskBytes: () => 20 * 1024 ** 3,
      readCpuFlags: async () => ({ text: "avx avx2 fma", available: true }),
      readVramBytes: async () => 8 * 1024 ** 3,
      readLabels: async () => ({ cpuModel: "Test CPU", gpuName: "Test GPU" }),
    });
    expect(present).toMatchObject({ ramBytes: 16 * 1024 ** 3, vramBytes: 8 * 1024 ** 3, cpuCores: 8, avx2: true, cpuModel: "Test CPU", gpuName: "Test GPU", instructionProbe: "ok", cuda: false, metal: false, gpuBackend: "none" });
    const cuda = await probeHardware("/models", {
      totalMem: () => 16 * 1024 ** 3,
      cpuCores: () => 8,
      arch: "x64",
      platform: "win32",
      freeDiskBytes: () => 20 * 1024 ** 3,
      readCpuFlags: async () => ({ text: "avx2", available: true }),
      readVramBytes: async () => 8 * 1024 ** 3,
      readLabels: async () => ({ cpuModel: "Test CPU", gpuName: null }),
      readAccelerator: async () => ({ cuda: true, metal: false, gpuName: "NVIDIA GeForce RTX 4070" }),
    });
    expect(cuda).toMatchObject({ cuda: true, metal: false, gpuBackend: "cuda", gpuName: "NVIDIA GeForce RTX 4070" });
    const metal = await probeHardware("/models", {
      totalMem: () => 16 * 1024 ** 3,
      cpuCores: () => 8,
      arch: "arm64",
      platform: "darwin",
      freeDiskBytes: () => 20 * 1024 ** 3,
      readCpuFlags: async () => ({ text: "", available: true }),
      readVramBytes: async () => null,
    });
    expect(metal).toMatchObject({ cuda: false, metal: true, gpuBackend: "metal", gpuName: "Apple GPU" });
    expect(parseNvidiaQuery("NVIDIA GeForce RTX 4090, 8.9\n")).toEqual({ name: "NVIDIA GeForce RTX 4090", cuda: true });
    expect(parseNvidiaQuery("NVIDIA GeForce RTX 4090, N/A")).toEqual({ name: "NVIDIA GeForce RTX 4090", cuda: false });
    expect(parseNvidiaQuery("NVIDIA GeForce RTX 4070")).toEqual({ name: "NVIDIA GeForce RTX 4070", cuda: true });
    expect(parseNvidiaQuery("")).toBeNull();
    expect(appleGpuLabel("Apple M3 Pro")).toBe("Apple M3 Pro");
    expect(appleGpuLabel("")).toBe("Apple GPU");
    const unknown = await probeHardware("/models", {
      totalMem: () => 8 * 1024 ** 3,
      cpuCores: () => 0,
      arch: "x64",
      freeDiskBytes: () => 0,
      readCpuFlags: async () => ({ text: "", available: false }),
      readVramBytes: async () => null,
    });
    expect(unknown.avx2).toBe(false);
    expect(unknown.instructionProbe).toBe("unavailable");
    expect(unknown.cpuCores).toBe(1);
    expect(unknown.gpuName).toBeNull();
    expect(unknown.cpuModel).toBe("");
    expect(unknown.cuda).toBe(false);
    expect(unknown.metal).toBe(false);
    expect(unknown.gpuBackend).toBe("none");
  });
});

describe("inference setup and monitor API", () => {
  const dirs: string[] = [];
  let server: Server | undefined;
  const token = "a".repeat(64);
  const probe: HardwareProbeDeps = {
    totalMem: () => 16 * 1024 ** 3,
    cpuCores: () => 8,
    arch: "x64",
    freeDiskBytes: () => 40 * 1024 ** 3,
    readCpuFlags: async () => ({ text: "avx2", available: true }),
    readVramBytes: async () => 8 * 1024 ** 3,
    readLabels: async () => ({ cpuModel: "Test CPU", gpuName: "Test GPU" }),
    readAccelerator: async () => ({ cuda: true, metal: false, gpuName: "Test GPU" }),
    platform: "win32",
  };
  afterEach(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  async function launch(extra: Partial<NonNullable<Parameters<typeof createDesktopServer>[1]>> = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-metrics-"));
    dirs.push(dir);
    let calls = 0;
    const payload = Buffer.from("abcd");
    const catalog: LocalModelSpec[] = [{
      id: "tiny-tool",
      label: "Tiny Q4",
      fileName: "tiny.gguf",
      url: "http://127.0.0.1/tiny.gguf",
      bytes: payload.length,
      sha256: createHash("sha256").update(payload).digest("hex"),
      supportsTools: true,
      contextTokens: 512,
      minRamBytes: 1,
      minVramBytes: null,
      minCpuCores: 1,
    }];
    server = createDesktopServer(token, { ...extra, dataDir: dir, modelsDir: dir, hardwareProbe: probe, modelCatalog: catalog, modelFetch: async () => { calls += 1; return new Response(new Uint8Array(payload)); }, detectOllama: async () => false });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    const request = (route: string, method = "GET", body?: unknown) => fetch(`${origin}/${token}/api${route}`, method === "GET" ? {} : { method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    return { request, downloads: () => calls };
  }

  it("asks before downloading and keeps later or no from starting a transfer", async () => {
    const { request, downloads } = await launch();
    const first = await (await request("/inference")).json() as { setup: { choice: string; prompt: boolean }; hardware: { cpuModel: string; gpuName: string; cpuCores: number; avx2: boolean; cuda: boolean; gpuBackend: string }; gpu: { backend: string; preference: string; layers: number; capacity: number } };
    expect(first.setup).toEqual({ choice: "pending", prompt: true });
    expect(first.hardware).toMatchObject({ cpuModel: "Test CPU", gpuName: "Test GPU", cpuCores: 8, avx2: true, cuda: true, gpuBackend: "cuda" });
    expect(first.gpu).toEqual({ backend: "cuda", preference: "auto", layers: 999, capacity: 24 });
    const listed = first as { models?: { id: string; fits: boolean }[] };
    expect(listed.models?.map((model) => model.id)).toEqual(["tiny-tool"]);
    expect((await request("/inference/model", "POST", { id: "missing-model" })).status).toBe(400);
    expect((await request("/inference/model", "POST", { id: "tiny-tool" })).status).toBe(200);
    expect((await request("/inference/gpu", "POST", { preference: "gpu" })).status).toBe(200);
    const chosen = await (await request("/inference")).json() as { model: { id: string } | null; gpu: { preference: string; layers: number } };
    expect(chosen.model?.id).toBe("tiny-tool");
    expect(chosen.gpu).toMatchObject({ preference: "gpu", layers: 999 });
    expect(downloads()).toBe(0);
    expect((await request("/inference/setup-choice", "POST", { choice: "later" })).status).toBe(200);
    const later = await (await request("/inference")).json() as { setup: { choice: string; prompt: boolean }; mode: string };
    expect(later.setup.choice).toBe("later");
    expect(later.setup.prompt).toBe(false);
    expect(later.mode).toBe("byok");
    expect(downloads()).toBe(0);
    const again = await (await request("/inference/setup-choice", "POST", { choice: "prompt" })).json() as { setup: { prompt: boolean } };
    expect(again.setup.prompt).toBe(true);
    expect((await request("/inference/setup-choice", "POST", { choice: "decline" })).status).toBe(200);
    const declined = await (await request("/inference")).json() as { setup: { choice: string; prompt: boolean } };
    expect(declined.setup).toEqual({ choice: "declined", prompt: false });
    expect(downloads()).toBe(0);
    const monitor = await (await request("/inference/monitor")).json() as { process: { cpuPercent: null }; session: { totalTokens: number; contextPercent: number } };
    expect(monitor.process.cpuPercent).toBeNull();
    expect(monitor.session).toMatchObject({ totalTokens: 0, contextPercent: 0 });
    const installed = await (await request("/inference/setup-choice", "POST", { choice: "install" })).json() as { model: { id?: string; phase?: string } | null; selectionReason: string | null };
    expect(installed.model?.id).toBe("tiny-tool");
    await vi.waitFor(() => expect(downloads()).toBeGreaterThan(0));
  });

  it("aborts local mode when the engine is missing and never calls a provider or a download", async () => {
    const factory = vi.fn(() => ({ model: "cloud", getMonthlyEstimate: () => 0, complete: vi.fn() }) as LocalProvider);
    const missing = { phase: "missing_binary" as const, port: null, baseUrl: null };
    const { request, downloads } = await launch({
      providerFactory: factory as unknown as typeof import("../local-provider.js").createLocalOpenRouterProvider,
      localRuntime: {
        inspect: async () => missing,
        start: async () => missing,
        stop: async () => ({ phase: "stopped", port: null, baseUrl: null }),
        status: async () => missing,
        metrics: async () => ({ cpuPercent: 25, rssBytes: 8 * 1024 ** 3, vramBytes: 2 * 1024 ** 3 }),
      },
    });
    const installed = await (await request("/inference/setup-choice", "POST", { choice: "install" })).json() as {
      mode: string;
      runtime: { phase: string };
      engine: { missing: boolean; message: string };
      model: { error: string | null } | null;
    };
    const message = "Die lokale Inferenz-Engine fehlt in dieser Installation. Es wurde kein Cloud-Anbieter kontaktiert.";
    expect(installed.mode).toBe("local");
    expect(installed.runtime.phase).toBe("missing_binary");
    expect(installed.engine).toEqual({ missing: true, message });
    expect(installed.model?.error).toBe(message);
    expect(downloads()).toBe(0);
    const chat = await request("/chat", "POST", { text: "Lokal" });
    expect(chat.status).toBe(500);
    expect(await chat.json()).toEqual({ error: message, code: "missing_binary" });
    expect(factory).not.toHaveBeenCalled();
    expect(downloads()).toBe(0);
    const monitor = await (await request("/inference/monitor")).json() as { process: { cpuPercent: number; ramPercent: number; vramPercent: number }; session: { totalTokens: number; contextPercent: number } };
    expect(monitor.process).toMatchObject({ cpuPercent: 25, ramPercent: 50, vramPercent: 25 });
    expect(monitor.session).toMatchObject({ totalTokens: 0, contextPercent: 0 });
  });
});
