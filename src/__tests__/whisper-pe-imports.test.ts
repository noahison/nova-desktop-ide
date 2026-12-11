import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatWhisperExitCode, isDllNotFoundExit, STATUS_DLL_NOT_FOUND, unsignedExitCode } from "../desktop-dictation.js";
import { isWindowsSystemDll, listPeImportDlls, resolveBundledImports } from "../../scripts/pe-imports.mjs";

describe("whisper exit diagnostics", () => {
  it("formats signed Windows STATUS_DLL_NOT_FOUND as hex", () => {
    expect(unsignedExitCode(-1073741515)).toBe(STATUS_DLL_NOT_FOUND);
    expect(isDllNotFoundExit(-1073741515)).toBe(true);
    expect(formatWhisperExitCode(-1073741515)).toContain("0xC0000135");
  });
});

describe("whisper PE import packaging", () => {
  const whisperDir = path.resolve("resources/models/whisper");
  const bin = path.join(whisperDir, "whisper-cli.exe");

  it("ships whisper-cli without SDL2 and with MSVC/OpenMP DLLs for PE closure", () => {
    expect(fs.existsSync(bin)).toBe(true);
    expect(fs.existsSync(path.join(whisperDir, "vcomp140.dll"))).toBe(true);
    expect(fs.existsSync(path.join(whisperDir, "SDL2.dll"))).toBe(false);

    const imports = listPeImportDlls(bin);
    expect(imports.map((name) => name.toLowerCase())).not.toContain("sdl2.dll");
    expect(imports.map((name) => name.toLowerCase())).toEqual(expect.arrayContaining(["whisper.dll", "ggml.dll"]));

    const cpu = fs.readdirSync(whisperDir).filter((name) => /^ggml-cpu-.*\.dll$/i.test(name));
    const pe = resolveBundledImports(whisperDir, ["whisper-cli.exe", ...cpu]);
    expect(pe.missing).toEqual([]);
    expect(pe.resolved.map((name) => name.toLowerCase())).toEqual(
      expect.arrayContaining(["whisper-cli.exe", "whisper.dll", "ggml.dll", "ggml-base.dll", "vcomp140.dll", "msvcp140.dll"]),
    );
    expect(pe.systemSkipped.some((name) => isWindowsSystemDll(name))).toBe(true);
  });
});
