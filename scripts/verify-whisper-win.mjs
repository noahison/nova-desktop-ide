#!/usr/bin/env node
/**
 * Verifies whisper.cpp binaries + model are present for packaging / win-unpacked.
 * Usage:
 *   node scripts/verify-whisper-win.mjs [root] [--strict] [--list]
 * root defaults to resources/models/whisper; for packaged checks pass
 * release-final/win-unpacked (looks under resources/models/whisper).
 */
import fs from "node:fs";
import path from "node:path";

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
const required = [
  "whisper-cli.exe",
  "ggml-tiny-q5_1.bin",
  "SDL2.dll",
  "whisper.dll",
  "ggml.dll",
];

console.log(`[verify-whisper-win] root=${dir} strict=${strict}`);

if (!fs.existsSync(dir)) {
  console.error(`[verify-whisper-win] missing directory: ${dir}`);
  process.exit(strict ? 1 : 0);
}

const missing = [];
for (const name of required) {
  const full = path.join(dir, name);
  if (!fs.existsSync(full)) {
    missing.push(name);
    console.error(`[verify-whisper-win] MISSING ${name}`);
  } else {
    const size = fs.statSync(full).size;
    // Guard against Git LFS pointer stubs.
    if (size < 1024 && name.endsWith(".exe")) {
      missing.push(name);
      console.error(`[verify-whisper-win] TOO SMALL (LFS?) ${name} size=${size}`);
    } else if (size < 1_000_000 && name.endsWith(".bin")) {
      missing.push(name);
      console.error(`[verify-whisper-win] TOO SMALL (LFS?) ${name} size=${size}`);
    } else {
      console.log(`[verify-whisper-win] OK ${name} (${size} bytes)`);
    }
  }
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
