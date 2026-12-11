import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inspectWhisperSetup, resolveWhisperPaths } from "../desktop-dictation.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-whisper-pkg-"));
  dirs.push(dir);
  return dir;
}

describe("packaged whisper path resolution", () => {
  it("resolves whisper-cli + model from process.resourcesPath/models/whisper", () => {
    const resources = tempDir();
    const whisper = path.join(resources, "models", "whisper");
    fs.mkdirSync(whisper, { recursive: true });
    const binName = process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli";
    fs.writeFileSync(path.join(whisper, binName), "bin");
    fs.writeFileSync(path.join(whisper, "ggml-tiny-q5_1.bin"), "model");

    const previous = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath = resources;
    try {
      const paths = resolveWhisperPaths({}, path.join(tempDir(), "unused"), fs.existsSync);
      expect(paths?.bin).toBe(path.join(whisper, binName));
      expect(paths?.model).toBe(path.join(whisper, "ggml-tiny-q5_1.bin"));

      const setup = inspectWhisperSetup(
        { NOVA_RESOURCES_PATH: resources, AUTOMATON_WHISPER_DIR: whisper },
        path.join(tempDir(), "user-models"),
        fs.existsSync,
      );
      expect(setup.paths).toEqual(paths);
    } finally {
      if (previous === undefined) delete (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
      else (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath = previous;
    }
  });

  it("reports missing_binary when only the model is packaged", () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, "ggml-tiny-q5_1.bin"), "model");
    const setup = inspectWhisperSetup({}, dir, fs.existsSync);
    expect(setup.paths).toBeNull();
    expect(setup.issue).toBe("missing_binary");
  });
});
