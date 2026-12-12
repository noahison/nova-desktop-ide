#!/usr/bin/env node
/**
 * Verifies whisper.cpp binaries + model for packaging / win-unpacked.
 * Usage:
 *   node scripts/verify-whisper-win.mjs [root] [--strict] [--list]
 *
 * Checks:
 * - whisper-cli.exe + ggml model present (not LFS stubs)
 * - app-local MSVC/OpenMP DLLs present (VCOMP140 required by ggml-base)
 * - recursive PE import closure for whisper-cli.exe (+ shipped DLLs)
 * - at least one ggml-cpu-*.dll backend present (LoadLibrary backends)
 * SDL2 is NOT required: NOVA captures audio and feeds WAV to whisper-cli.
 */
import fs from "node:fs";
import path from "node:path";
import { listPeImportDlls, resolveBundledImports } from "./pe-imports.mjs";

const args = process.argv.slice(2);
const strict = args.includes("--strict");
const list = args.includes("--list");
const rootArg = args.find((a) => !a.startsWith("--")) ?? "resources/models/whisper";

function resolveWhisperDir(input) {
  const abs = path.resolve(input);
  if (fs.existsSync(path.join(abs, "whisper-cli.exe")) || fs.existsSync(path.join(abs, "ggml-tiny-q5_1.bin"))) {
    return abs;
  }
  const nested = path.join(abs, "resources", "models", "whisper");
  if (fs.existsSync(nested)) return nested;
  return abs;
}

const dir = resolveWhisperDir(rootArg);
const requiredFiles = [
  "whisper-cli.exe",
  "ggml-tiny-q5_1.bin",
  "whisper.dll",
  "ggml.dll",
  "ggml-base.dll",
  "msvcp140.dll",
  "vcruntime140.dll",
  "vcruntime140_1.dll",
  "vcomp140.dll",
];

console.log(`[verify-whisper-win] root=${dir} strict=${strict}`);

if (!fs.existsSync(dir)) {
  console.error(`[verify-whisper-win] missing directory: ${dir}`);
  process.exit(strict ? 1 : 0);
}

const missing = [];
for (const name of requiredFiles) {
  const full = path.join(dir, name);
  if (!fs.existsSync(full)) {
    missing.push(name);
    console.error(`[verify-whisper-win] MISSING ${name}`);
    continue;
  }
  const size = fs.statSync(full).size;
  if (size < 1024 && (name.endsWith(".exe") || name.endsWith(".dll"))) {
    missing.push(name);
    console.error(`[verify-whisper-win] TOO SMALL (LFS?) ${name} size=${size}`);
  } else if (size < 1_000_000 && name.endsWith(".bin")) {
    missing.push(name);
    console.error(`[verify-whisper-win] TOO SMALL (LFS?) ${name} size=${size}`);
  } else {
    console.log(`[verify-whisper-win] OK ${name} (${size} bytes)`);
  }
}

const cpuBackends = fs.readdirSync(dir).filter((name) => /^ggml-cpu-.*\.dll$/i.test(name));
if (!cpuBackends.length) {
  missing.push("ggml-cpu-*.dll");
  console.error("[verify-whisper-win] MISSING ggml-cpu-*.dll backend");
} else {
  console.log(`[verify-whisper-win] OK cpu backends=${cpuBackends.length} (${cpuBackends.sort().join(", ")})`);
}

if (fs.existsSync(path.join(dir, "SDL2.dll"))) {
  console.log("[verify-whisper-win] note: SDL2.dll present but unused by whisper-cli (only whisper-stream)");
}

try {
  const imports = listPeImportDlls(path.join(dir, "whisper-cli.exe"));
  const hasSdl = imports.some((name) => name.toLowerCase() === "sdl2.dll");
  console.log(`[verify-whisper-win] whisper-cli.exe imports=${imports.join(", ")}`);
  if (hasSdl) {
    missing.push("whisper-cli.exe unexpectedly imports SDL2.dll");
    console.error("[verify-whisper-win] FAIL whisper-cli.exe imports SDL2.dll — prefer a non-SDL build");
  }
} catch (error) {
  missing.push("whisper-cli.exe PE parse");
  console.error(`[verify-whisper-win] FAIL reading whisper-cli.exe imports: ${error instanceof Error ? error.message : error}`);
}

const peRoots = ["whisper-cli.exe", ...cpuBackends];
const pe = resolveBundledImports(dir, peRoots);
for (const name of pe.resolved) console.log(`[verify-whisper-win] PE resolved ${name}`);
if (pe.missing.length) {
  for (const name of pe.missing) {
    missing.push(name);
    console.error(`[verify-whisper-win] PE MISSING dependency ${name}`);
  }
} else {
  console.log(`[verify-whisper-win] OK PE import closure (roots=${peRoots.length}, resolved=${pe.resolved.length})`);
}

if (list) {
  const entries = fs.readdirSync(dir).sort();
  console.log(`[verify-whisper-win] file count=${entries.length}`);
  for (const name of entries) console.log(`[verify-whisper-win]   ${name}`);
}

if (missing.length) {
  console.error(`[verify-whisper-win] FAILED missing=${missing.join(",")}`);
  process.exit(strict ? 1 : 0);
}
console.log("[verify-whisper-win] OK whisper bundle");
