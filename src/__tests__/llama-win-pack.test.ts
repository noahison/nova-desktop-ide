import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assessLlamaTree, isCudaStubName } from "../../scripts/llama-win-pack.mjs";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-win-pack-"));
  dirs.push(dir);
  return dir;
}

function writePe(file: string, size: number): void {
  const buf = Buffer.alloc(size);
  buf[0] = 0x4d;
  buf[1] = 0x5a;
  fs.writeFileSync(file, buf);
}

describe("windows llama package gate", () => {
  it("rejects LFS pointers, CUDA stubs, and incomplete fragments for the Vulkan build", () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, "llama-server.exe"), "version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 10\n");
    fs.writeFileSync(path.join(dir, "ggml-cuda.dll"), "version https://git-lfs.github.com/spec/v1\n");
    fs.writeFileSync(path.join(dir, "llama-server.exe.partial"), "");
    const rejected = assessLlamaTree(dir, "vulkan");
    expect(rejected.ok).toBe(false);
    expect(rejected.errors.join("\n")).toMatch(/Git-LFS-Pointer/);
    expect(rejected.errors.join("\n")).toMatch(/CUDA-Stub/);
    expect(rejected.errors.join("\n")).toMatch(/Fragment/);
    expect(isCudaStubName("cublasLt64_12.dll")).toBe(true);
  });

  it("accepts a Vulkan tree and still rejects a leftover CUDA DLL", () => {
    const dir = tempDir();
    writePe(path.join(dir, "llama-server.exe"), 8192);
    writePe(path.join(dir, "llama-server-impl.dll"), 1_000_000);
    writePe(path.join(dir, "ggml-vulkan.dll"), 1_000_000);
    writePe(path.join(dir, "ggml.dll"), 8192);
    expect(assessLlamaTree(dir, "vulkan").ok).toBe(true);
    writePe(path.join(dir, "cudart64_12.dll"), 8192);
    const withCuda = assessLlamaTree(dir, "vulkan");
    expect(withCuda.ok).toBe(false);
    expect(withCuda.errors.join("\n")).toMatch(/cudart64_12.dll/);
  });
});
