import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LOCAL_MODEL_CATALOG, type LocalModelSpec } from "../core/inference-runtime.js";
import { InferenceCoordinator } from "../infrastructure/inference/inference-coordinator.js";
import type { HardwareProbeDeps } from "../infrastructure/inference/hardware-probe.js";

const dirs: string[] = [];
const GB = 1024 * 1024 * 1024;

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-dl-cancel-"));
  dirs.push(dir);
  return dir;
}

function tinySpec(id: string, fileName: string, bytes: number, body: Buffer): LocalModelSpec {
  return {
    id,
    label: id,
    fileName,
    url: "https://huggingface.co/demo/tiny/resolve/main/" + fileName,
    bytes,
    sha256: createHash("sha256").update(body).digest("hex"),
    contextTokens: 2048,
    supportsTools: true,
    minRamBytes: 1,
    minVramBytes: null,
    minCpuCores: 1,
    autoSelect: true,
  };
}

describe("download cancel + cleanup", () => {
  it("cancels an in-flight GGUF download, reports cancelled, and deletes the partial", async () => {
    const data = tempDir();
    const models = path.join(data, "models");
    fs.mkdirSync(models, { recursive: true });

    const payload = Buffer.alloc(64 * 1024, 7);
    const spec = tinySpec("tiny-cancel", "tiny-cancel.gguf", payload.length, payload);

    let releaseChunk: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      releaseChunk = resolve;
    });

    const fetchImpl: typeof fetch = async (_input, init) => {
      const signal = init?.signal;
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(payload.subarray(0, 4096));
          await Promise.race([
            gate,
            new Promise<void>((_, reject) => {
              if (!signal) return;
              if (signal.aborted) {
                reject(new DOMException("aborted", "AbortError"));
                return;
              }
              signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
            }),
          ]).catch(() => undefined);
          if (signal?.aborted) {
            controller.error(new DOMException("aborted", "AbortError"));
            return;
          }
          controller.enqueue(payload.subarray(4096));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-length": String(payload.length) },
      });
    };

    const probe: HardwareProbeDeps = {
      totalMem: () => 64 * GB,
      cpuCores: () => 8,
      arch: "x64",
      freeDiskBytes: () => 200 * GB,
      readCpuFlags: async () => ({ text: "avx2", available: true }),
      readVramBytes: async () => 24 * GB,
    };

    const runtime = new InferenceCoordinator(
      {
        dir: data,
        log() {},
        async publicConfig() {
          return { hasApiKey: false, baseURL: "", model: "", localEngine: "llama" };
        },
        async activateByok() {
          return {};
        },
        byokProvider() {
          return null;
        },
      },
      models,
      {
        async start() {
          return { phase: "ready", port: 1, baseUrl: "http://127.0.0.1:1" };
        },
        async stop() {
          return { phase: "stopped", port: null, baseUrl: null };
        },
        async status() {
          return { phase: "stopped", port: null, baseUrl: null };
        },
        async inspect() {
          return { phase: "stopped", port: null, baseUrl: null };
        },
      },
      [spec, ...LOCAL_MODEL_CATALOG],
      probe,
      fetchImpl,
      async () => false,
    );

    await runtime.setMode("local");
    await runtime.setLocalModel("tiny-cancel");

    // Wait until partial bytes land.
    for (let i = 0; i < 50; i++) {
      const snap = await runtime.snapshot();
      if ((snap.model?.received ?? 0) > 0 || snap.model?.phase === "downloading") break;
      await new Promise((r) => setTimeout(r, 20));
    }

    const before = await runtime.snapshot();
    expect(before.model?.phase === "downloading" || before.model?.phase === "verifying" || (before.model?.received ?? 0) > 0).toBe(true);

    await runtime.cancelDownload();
    releaseChunk?.();

    const after = await runtime.snapshot();
    expect(after.model?.phase).toBe("cancelled");
    expect(after.model?.received).toBe(0);
    expect(fs.existsSync(path.join(models, "tiny-cancel.gguf.partial"))).toBe(false);
    expect(fs.existsSync(path.join(models, "tiny-cancel.gguf"))).toBe(false);
  }, 20_000);

  it("does not delete a verified installed GGUF during cancel cleanup", async () => {
    const data = tempDir();
    const models = path.join(data, "models");
    fs.mkdirSync(models, { recursive: true });
    const body = Buffer.from("installed-bytes");
    const spec = tinySpec("keep-me", "keep-me.gguf", body.length, body);
    fs.writeFileSync(path.join(models, "keep-me.gguf"), body);
    fs.writeFileSync(path.join(models, "keep-me.gguf.verified"), `${spec.sha256} ${body.length}\n`);
    fs.writeFileSync(path.join(models, "keep-me.gguf.partial"), "stale");

    const probe: HardwareProbeDeps = {
      totalMem: () => 64 * GB,
      cpuCores: () => 8,
      arch: "x64",
      freeDiskBytes: () => 200 * GB,
      readCpuFlags: async () => ({ text: "avx2", available: true }),
      readVramBytes: async () => null,
    };

    const runtime = new InferenceCoordinator(
      {
        dir: data,
        log() {},
        async publicConfig() {
          return { hasApiKey: false, baseURL: "", model: "", localEngine: "llama" };
        },
        async activateByok() {
          return {};
        },
        byokProvider() {
          return null;
        },
      },
      models,
      undefined,
      [spec],
      probe,
      async () => {
        throw new Error("no network");
      },
      async () => false,
    );

    // Constructor orphan sweep should remove .partial but keep verified final.
    expect(fs.existsSync(path.join(models, "keep-me.gguf.partial"))).toBe(false);
    expect(fs.existsSync(path.join(models, "keep-me.gguf"))).toBe(true);
    expect(fs.existsSync(path.join(models, "keep-me.gguf.verified"))).toBe(true);

    await runtime.cancelDownload();
    expect(fs.existsSync(path.join(models, "keep-me.gguf"))).toBe(true);
  });
});
