import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LOCAL_MODEL_CATALOG, localModelOptions, selectLocalModel, type HardwareProfile, type LocalModelSpec } from "../core/inference-runtime.js";
import { InferenceCoordinator } from "../infrastructure/inference/inference-coordinator.js";
import { downloadOpenModel } from "../infrastructure/inference/model-download.js";
import {
  MODEL_SUGGESTIONS,
  buildImportedSpec,
  cleanModelQuery,
  ggufNameFromUrl,
  isSafeModelDirectory,
  parseRepoIds,
  pickGgufSibling,
  readModelLibrary,
  scanModelFolder,
  searchHuggingFaceModels,
} from "../infrastructure/inference/model-library.js";
import type { HardwareProbeDeps } from "../infrastructure/inference/hardware-probe.js";

const GB = 1024 ** 3;
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-library-"));
  dirs.push(dir);
  return dir;
}

const comfortable: HardwareProfile = {
  ramBytes: 32 * GB,
  vramBytes: null,
  cpuCores: 8,
  avx2: true,
  arch: "x64",
  freeDiskBytes: 40 * GB,
  instructionProbe: "ok",
};

describe("local model library", () => {
  it("offers more than the built-in Qwen pair and does not auto-select an imported file", () => {
    expect(MODEL_SUGGESTIONS.map((model) => model.id)).toEqual(expect.arrayContaining(["qwen3.5-4b", "gemma-3-1b-it", "nemotron-3.5-bolt-e4b"]));
    expect(MODEL_SUGGESTIONS.every((model) => model.url.startsWith("https://huggingface.co/") && model.fileName.endsWith(".gguf"))).toBe(true);
    expect(ggufNameFromUrl(MODEL_SUGGESTIONS[0]!.url)).toBe(MODEL_SUGGESTIONS[0]!.fileName);
    expect(ggufNameFromUrl("https://example.com/model.gguf?token=secret")).toBeNull();
    expect(cleanModelQuery("Gemma 4")).toBe("Gemma 4");
    expect(cleanModelQuery("a")).toBeNull();
    expect(isSafeModelDirectory(path.parse(os.tmpdir()).root)).toBe(false);
    const huge: LocalModelSpec = {
      ...LOCAL_MODEL_CATALOG[1]!,
      id: "huge-import",
      label: "Huge",
      fileName: "huge-import.gguf",
      bytes: 20 * GB,
      autoSelect: false,
      minRamBytes: 8 * GB,
      minVramBytes: null,
      minCpuCores: 2,
    };
    expect(selectLocalModel(comfortable, [...LOCAL_MODEL_CATALOG, huge]).model?.id).toBe("qwen2.5-7b-instruct");
    expect(localModelOptions(comfortable, [...LOCAL_MODEL_CATALOG, huge]).some((model) => model.id === "huge-import" && model.fits)).toBe(true);
    const imported = buildImportedSpec({ fileName: "gemma-local.gguf", url: "", bytes: 32, sha256: "ab".repeat(32), absolutePath: path.join(tempDir(), "gemma-local.gguf") });
    expect(imported).toMatchObject({ id: "gemma-local", autoSelect: false, supportsTools: true });
  });

  it("scans one folder, imports a local GGUF, and keeps the built-in catalog", async () => {
    const models = tempDir();
    const data = tempDir();
    const folder = tempDir();
    fs.writeFileSync(path.join(folder, "gemma-local.gguf"), "gguf-bytes");
    fs.writeFileSync(path.join(folder, "notes.txt"), "nope");
    fs.mkdirSync(path.join(folder, "nested"));
    fs.writeFileSync(path.join(folder, "nested", "qwen-extra.gguf"), "more-bytes");
    fs.mkdirSync(path.join(folder, "nested", "deeper"));
    fs.writeFileSync(path.join(folder, "nested", "deeper", "skip.gguf"), "too-deep");
    const found = scanModelFolder(folder).map((file) => file.fileName).sort();
    expect(found).toEqual(["gemma-local.gguf", "qwen-extra.gguf"]);
    expect(scanModelFolder(path.parse(folder).root)).toEqual([]);

    const probe: HardwareProbeDeps = {
      totalMem: () => 32 * GB,
      cpuCores: () => 8,
      arch: "x64",
      freeDiskBytes: () => 40 * GB,
      readCpuFlags: async () => ({ text: "avx2", available: true }),
      readVramBytes: async () => null,
    };
    const runtime = new InferenceCoordinator({
      dir: data,
      log() {},
      async publicConfig() { return { hasApiKey: false, baseURL: "", model: "" }; },
      async activateByok() { return {}; },
      byokProvider() { return null; },
    }, models, undefined, LOCAL_MODEL_CATALOG, probe, async () => { throw new Error("offline"); }, async () => false);
    await runtime.importModelFile(path.join(folder, "gemma-local.gguf"));
    const snapshot = await runtime.snapshot();
    expect(snapshot.models.some((model) => model.id === "gemma-local")).toBe(true);
    expect(snapshot.models.some((model) => model.id === "qwen2.5-7b-instruct")).toBe(true);
    expect(readModelLibrary(path.join(models, "library.json")).find((model) => model.id === "gemma-local")?.autoSelect).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(models, "extra-roots.json"), "utf8"))).toContain(path.resolve(folder));
    await runtime.setLocalModel("gemma-local");
    expect((await runtime.snapshot()).model?.id).toBe("gemma-local");
  });

  it("downloads a URL once the bytes are hashed and searches Hugging Face results", async () => {
    const dir = tempDir();
    const payload = Buffer.from("remote-gguf");
    const saved = await downloadOpenModel(dir, "remote.gguf", "https://huggingface.co/org/repo/resolve/main/remote.gguf", {
      fetch: async () => new Response(payload, { status: 200, headers: { "content-length": String(payload.length) } }),
    });
    expect(saved.bytes).toBe(payload.length);
    expect(saved.sha256).toBe(createHash("sha256").update(payload).digest("hex"));
    expect(fs.readFileSync(path.join(dir, "remote.gguf.verified"), "utf8")).toContain(saved.sha256);
    expect(pickGgufSibling(["split-00001-of-00002.gguf", "Model-Q8_0.gguf", "Model-Q4_K_M.gguf"])).toBe("Model-Q4_K_M.gguf");
    expect(parseRepoIds([{ id: "Qwen/Qwen3-4B-GGUF" }, { id: "../evil" }, { id: "not a repo" }])).toEqual(["Qwen/Qwen3-4B-GGUF"]);
    const hits = await searchHuggingFaceModels("Gemma 4", async (input) => {
      const url = String(input);
      if (url.includes("/api/models?")) return new Response(JSON.stringify([{ id: "org/Gemma-4-GGUF" }]), { status: 200 });
      return new Response(JSON.stringify({ siblings: [{ rfilename: "gemma-4-Q4_K_M.gguf" }, { rfilename: "README.md" }] }), { status: 200 });
    });
    expect(hits).toEqual([{ id: "gemma-4-q4_k_m", label: "gemma 4 Q4 K M", fileName: "gemma-4-Q4_K_M.gguf", url: "https://huggingface.co/org/Gemma-4-GGUF/resolve/main/gemma-4-Q4_K_M.gguf" }]);
    await expect(searchHuggingFaceModels("Qwen", async () => { throw new Error("offline"); })).rejects.toThrow();
  });
});
