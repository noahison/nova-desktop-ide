#!/usr/bin/env node
/**
 * Smoke-test the packaged whisper-cli.exe against a short WAV + bundled tiny model.
 * Usage:
 *   node scripts/smoke-whisper-win.mjs [win-unpacked-or-whisper-dir]
 *
 * Exit 0 only when whisper-cli exits 0. Prints exitCode (decimal + hex), cwd, stderr on failure.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const rootArg = process.argv[2] ?? "resources/models/whisper";
const timeoutMs = Number(process.env.WHISPER_SMOKE_TIMEOUT_MS || 60_000);

function resolveWhisperDir(input) {
  const abs = path.resolve(input);
  if (fs.existsSync(path.join(abs, "whisper-cli.exe"))) return abs;
  const nested = path.join(abs, "resources", "models", "whisper");
  if (fs.existsSync(path.join(nested, "whisper-cli.exe"))) return nested;
  return abs;
}

function pcm16leToneWav({ sampleRate = 16_000, seconds = 0.4, hz = 440 } = {}) {
  const samples = Math.max(1, Math.floor(sampleRate * seconds));
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    const t = i / sampleRate;
    const amp = Math.sin(2 * Math.PI * hz * t) * 0.2 * 32767;
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(amp))), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function formatExit(code) {
  if (code == null) return "null";
  const unsigned = code < 0 ? code + 0x100000000 : code;
  return `${code} (0x${unsigned.toString(16).toUpperCase()})`;
}

const dir = resolveWhisperDir(rootArg);
const bin = path.join(dir, "whisper-cli.exe");
const modelCandidates = ["ggml-tiny-q5_1.bin", "ggml-tiny.bin", "ggml-base-q5_1.bin", "ggml-small.bin"];
const modelName = modelCandidates.find((name) => fs.existsSync(path.join(dir, name)));
const model = modelName ? path.join(dir, modelName) : "";

console.log(`[smoke-whisper-win] dir=${dir}`);
console.log(`[smoke-whisper-win] bin=${bin}`);
console.log(`[smoke-whisper-win] model=${model || "(missing)"}`);

if (!fs.existsSync(bin) || !model) {
  console.error("[smoke-whisper-win] FAIL missing whisper-cli.exe or model");
  process.exit(1);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nova-whisper-smoke-"));
const wavPath = path.join(tmp, "tone.wav");
fs.writeFileSync(wavPath, pcm16leToneWav());

const args = ["-m", model, "-f", wavPath, "-l", "de", "-nt", "-np", "-ng"];
const env = { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH || ""}` };

console.log(`[smoke-whisper-win] cwd=${dir}`);
console.log(`[smoke-whisper-win] args=${args.join(" ")}`);

const child = spawn(bin, args, { cwd: dir, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
let stdout = "";
let stderr = "";
child.stdout.on("data", (chunk) => { stdout += chunk.toString("utf8"); });
child.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });

const timer = setTimeout(() => {
  console.error(`[smoke-whisper-win] FAIL timeout after ${timeoutMs}ms`);
  try { child.kill(); } catch { /* ignore */ }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(1);
}, timeoutMs);

child.on("error", (error) => {
  clearTimeout(timer);
  console.error(`[smoke-whisper-win] FAIL spawn: ${error.message}`);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(1);
});

child.on("close", (code) => {
  clearTimeout(timer);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  if (code === 0) {
    console.log(`[smoke-whisper-win] OK exit=${formatExit(code)}`);
    if (stdout.trim()) console.log(`[smoke-whisper-win] stdout=${stdout.trim().slice(0, 200)}`);
    process.exit(0);
  }
  console.error(`[smoke-whisper-win] FAIL exit=${formatExit(code)}`);
  console.error(`[smoke-whisper-win] binary=${bin}`);
  console.error(`[smoke-whisper-win] cwd=${dir}`);
  console.error(`[smoke-whisper-win] stderr=${stderr.trim() || "(empty)"}`);
  console.error(`[smoke-whisper-win] stdout=${stdout.trim() || "(empty)"}`);
  process.exit(1);
});
