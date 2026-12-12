import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildRuntimeHealth, probeLoopbackPort, scanDownloadFragments } from "../infrastructure/inference/runtime-health.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-health-"));
  dirs.push(dir);
  return dir;
}

describe("runtime health", () => {
  it("flags empty partials, browser fragments, and LFS weights, and keeps a resumable partial", () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, "model.gguf.partial"), "");
    fs.writeFileSync(path.join(dir, "page.crdownload"), "x");
    fs.writeFileSync(path.join(dir, "weights.gguf"), "version https://git-lfs.github.com/spec/v1\noid sha256:abc\n");
    fs.writeFileSync(path.join(dir, "resume.gguf.partial"), "partial-bytes");
    const scan = scanDownloadFragments(dir);
    expect(scan.broken.sort()).toEqual(["model.gguf.partial", "page.crdownload", "weights.gguf"]);
    expect(scan.resumable).toEqual(["resume.gguf.partial"]);
    expect(scanDownloadFragments(path.join(dir, "missing"))).toEqual({ broken: [], resumable: [] });
  });

  it("binds a loopback port and fails the report when the binary or fragments are bad", async () => {
    const port = await probeLoopbackPort();
    expect(port.ok).toBe(true);
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, "empty.gguf"), "");
    const report = await buildRuntimeHealth({ binaryOk: false, binaryDetail: "Git-LFS-Pointer", modelsDir: dir });
    expect(report.ok).toBe(false);
    expect(report.binaryOk).toBe(false);
    expect(report.binaryDetail).toMatch(/Git-LFS-Pointer/);
    expect(report.portFree).toBe(true);
    expect(report.fragmentsOk).toBe(false);
    expect(report.fragments).toContain("empty.gguf");
  });
});
