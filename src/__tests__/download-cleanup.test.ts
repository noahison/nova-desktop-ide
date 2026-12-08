import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  cleanupColibriPartial,
  cleanupLlamaPartial,
  cleanupOrphanPartials,
  rmWithRetry,
} from "../infrastructure/inference/download-cleanup.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-dl-clean-"));
  dirs.push(dir);
  return dir;
}

describe("download partial cleanup", () => {
  it("removes llama .partial files and retries locked deletes", () => {
    const root = tempDir();
    const partial = path.join(root, "model.gguf.partial");
    const final = path.join(root, "model.gguf");
    const marker = path.join(root, "model.gguf.verified");
    fs.writeFileSync(partial, "abcd");
    fs.writeFileSync(final, "FULLMODEL");
    fs.writeFileSync(marker, "deadbeef 9\n");

    const result = cleanupLlamaPartial(root, "model.gguf");
    expect(result.removed.some((p) => p.endsWith(".partial"))).toBe(true);
    expect(fs.existsSync(partial)).toBe(false);
    expect(fs.existsSync(final)).toBe(true);
    expect(fs.existsSync(marker)).toBe(true);
    expect(rmWithRetry(path.join(root, "missing.bin"))).toBe(true);
  });

  it("deletes incomplete Colibri dirs but keeps installed ones", () => {
    const root = tempDir();
    const incomplete = path.join(root, "colibri", "qwen-demo");
    const installed = path.join(root, "colibri", "olmoe-ready");
    fs.mkdirSync(incomplete, { recursive: true });
    fs.writeFileSync(path.join(incomplete, "weights.safetensors.part"), "partial");
    fs.mkdirSync(installed, { recursive: true });
    fs.writeFileSync(path.join(installed, "config.json"), "{}");
    fs.writeFileSync(path.join(installed, ".colibri-download.json"), "{}");

    expect(cleanupColibriPartial(root, "qwen-demo").removed.length).toBeGreaterThan(0);
    expect(fs.existsSync(incomplete)).toBe(false);

    const keep = cleanupColibriPartial(root, "olmoe-ready");
    expect(keep.removed).toEqual([]);
    expect(fs.existsSync(installed)).toBe(true);
  });

  it("sweeps orphan partials on startup without touching complete installs", () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, "tiny.gguf.partial"), "xx");
    fs.writeFileSync(path.join(root, "ready.gguf"), "DONE");
    fs.writeFileSync(path.join(root, "ready.gguf.verified"), "abc 4\n");

    const incomplete = path.join(root, "colibri", "broken-moe");
    fs.mkdirSync(incomplete, { recursive: true });
    fs.writeFileSync(path.join(incomplete, "a.part"), "p");

    const complete = path.join(root, "colibri", "good-moe");
    fs.mkdirSync(complete, { recursive: true });
    fs.writeFileSync(path.join(complete, "config.json"), "{}");

    const result = cleanupOrphanPartials(root);
    expect(result.removed.some((p) => p.endsWith("tiny.gguf.partial"))).toBe(true);
    expect(fs.existsSync(path.join(root, "tiny.gguf.partial"))).toBe(false);
    expect(fs.existsSync(path.join(root, "ready.gguf"))).toBe(true);
    expect(fs.existsSync(incomplete)).toBe(false);
    expect(fs.existsSync(complete)).toBe(true);
  });
});
