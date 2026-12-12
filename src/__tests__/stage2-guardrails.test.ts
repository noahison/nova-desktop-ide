import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parsePythonVersion, pythonMeetsMinimum } from "../infrastructure/inference/colibri-status.js";
import { listManagedModels, removeManagedModel } from "../infrastructure/inference/model-files.js";
import { isNewerVersion } from "../desktop/update-check.js";
import { redactDiagnosticText, redactLogLines, storeZip, writeDiagnosticZip } from "../desktop/diagnostics.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-stage2-"));
  dirs.push(dir);
  return dir;
}

describe("colibri python guard", () => {
  it("accepts Python 3.10 and newer and rejects older interpreters", () => {
    expect(pythonMeetsMinimum(parsePythonVersion("3.10.12"))).toBe(true);
    expect(pythonMeetsMinimum(parsePythonVersion("Python 3.11.4"))).toBe(true);
    expect(pythonMeetsMinimum(parsePythonVersion("3.9.18"))).toBe(false);
    expect(pythonMeetsMinimum(parsePythonVersion("not a version"))).toBe(false);
  });
});

describe("diagnostic redaction", () => {
  it("strips keys, bearer tokens, and long hex secrets and skips chat lines", () => {
    const cleaned = redactDiagnosticText("key=sk-live-secret-value token=abcdef0123456789abcdef0123456789abcd");
    expect(cleaned).not.toContain("sk-live");
    expect(cleaned).toContain("[redacted]");
    const logs = redactLogLines(["user: private chat", "Engine llama.cpp ready", "Bearer abcdefghijklmnop"]);
    expect(logs).toEqual(["Engine llama.cpp ready", "[redacted]"]);
  });

  it("writes a zip whose payload has no session token", () => {
    const dir = tempDir();
    const saved = writeDiagnosticZip({
      dir,
      version: "0.2.1",
      logs: ["ready", "token 0123456789abcdef0123456789abcdef"],
      hardware: { ramBytes: 1 },
      runtimeHealth: { ok: true },
      colibri: { available: false, tier: "optional-pro" },
      engine: { missing: false, message: null },
      localEngine: "llama",
    });
    const zip = fs.readFileSync(saved.file);
    expect(zip.subarray(0, 4).toString("hex")).toBe("504b0304");
    expect(zip.toString("utf8")).toContain("NOVA Desktop IDE");
    expect(zip.toString("utf8")).not.toMatch(/[a-f0-9]{32}/);
    expect(storeZip([{ name: "a.txt", data: Buffer.from("ok") }]).length).toBeGreaterThan(20);
  });
});

describe("model files", () => {
  it("lists and deletes a gguf inside the models folder and refuses a path escape", () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, "tiny.gguf"), "weights");
    fs.mkdirSync(path.join(dir, "colibri", "moe-1"), { recursive: true });
    fs.writeFileSync(path.join(dir, "colibri", "moe-1", "weights.safetensors"), "moe");
    const listed = listManagedModels(dir);
    expect(listed.files.map((file) => file.id).sort()).toEqual(["colibri:moe-1", "tiny.gguf"]);
    expect(removeManagedModel(dir, "../secret.gguf").ok).toBe(false);
    expect(removeManagedModel(dir, "tiny.gguf").ok).toBe(true);
    expect(fs.existsSync(path.join(dir, "tiny.gguf"))).toBe(false);
    expect(removeManagedModel(dir, "colibri:moe-1").removedBytes).toBeGreaterThan(0);
  });
});

describe("update versions", () => {
  it("notices a newer release and ignores the current tag", () => {
    expect(isNewerVersion("v0.3.0", "0.2.1")).toBe(true);
    expect(isNewerVersion("0.2.1", "v0.2.1")).toBe(false);
    expect(isNewerVersion("0.2.0", "0.2.1")).toBe(false);
  });
});
