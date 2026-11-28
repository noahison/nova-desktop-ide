// Offline dictation seam.
//
// Chromium's Web Speech API runs in the renderer and needs no app API key, but in a
// packaged Electron app it contacts Google's speech service. A firewall or VPN makes
// that fail with a network error. This module never calls that service and never
// downloads a model.
//
// Local engine: whisper.cpp (CLI) or a Node binding that uses the same arguments.
// The desktop shell ships whisper.cpp under resources/models/whisper and passes that
// directory as AUTOMATON_WHISPER_DIR. A packaged app also looks in
// process.resourcesPath/models/whisper. Environment overrides remain optional.
// Audio contract for POST /dictation/transcribe:
//   PCM signed 16-bit little-endian, mono, base64, sampleRate 16000.
//   The adapter writes a WAV and runs, with no shell and no network:
//   whisper-cli -m <model> -f <wav> -l de -nt -np -ng
// Other sample rates stay invalid until a local resampler exists.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type LocalTranscriptRequest = {
  audioBase64: string;
  sampleRate: number;
};

export type LocalEngineStatus = {
  engine: "whisper.cpp";
  ready: boolean;
  reason: string;
};

export type LocalTranscriber = {
  available(): boolean;
  describe(): LocalEngineStatus;
  transcribe(request: LocalTranscriptRequest): Promise<string>;
};

export type DictationCapability = {
  webSpeech: "renderer";
  webSpeechNote: string;
  local: LocalEngineStatus;
};

export type WhisperPaths = { bin: string; model: string };

export type WhisperProcessRequest = {
  bin: string;
  model: string;
  wav: Buffer;
};

const SAMPLE_RATES = new Set([8000, 16000, 22050, 44100, 48000]);
const MAX_AUDIO_CHARS = 1_400_000;
const MAX_AUDIO_BYTES = 1_000_000;
const NOT_CONFIGURED = "Die lokale Spracherkennung ist in dieser Installation nicht enthalten.";
const MODEL_FILES = ["ggml-tiny-q5_1.bin", "ggml-tiny.bin", "ggml-base-q5_1.bin", "ggml-small.bin"];
const WINDOWS_BINARIES = ["whisper-cli.exe", "main.exe"];
const UNIX_BINARIES = ["whisper-cli", "main"];

export class LocalDictationError extends Error {
  readonly code: "not_configured" | "invalid_audio" | "failed";
  constructor(code: "not_configured" | "invalid_audio" | "failed", message: string) {
    super(message);
    this.name = "LocalDictationError";
    this.code = code;
  }
}

export class UnconfiguredLocalTranscriber implements LocalTranscriber {
  available(): boolean {
    return false;
  }
  describe(): LocalEngineStatus {
    return { engine: "whisper.cpp", ready: false, reason: NOT_CONFIGURED };
  }
  async transcribe(_request: LocalTranscriptRequest): Promise<string> {
    throw new LocalDictationError("not_configured", NOT_CONFIGURED);
  }
}

export function dictationCapability(transcriber: LocalTranscriber): DictationCapability {
  return {
    webSpeech: "renderer",
    webSpeechNote: "Die Web Speech API läuft im Fenster ohne API-Schlüssel der App. Chromium kontaktiert dafür einen externen Sprachdienst und bricht hinter Firewall oder VPN ab.",
    local: transcriber.describe(),
  };
}

export function parseLocalTranscriptRequest(body: Record<string, unknown>): LocalTranscriptRequest {
  if (Object.keys(body).some((key) => key !== "audioBase64" && key !== "sampleRate")) {
    throw new LocalDictationError("invalid_audio", "Ungültige Transkriptionsanfrage.");
  }
  if (typeof body.audioBase64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.audioBase64) || body.audioBase64.length < 4 || body.audioBase64.length > MAX_AUDIO_CHARS) {
    throw new LocalDictationError("invalid_audio", "Audiodaten fehlen oder sind zu groß.");
  }
  if (typeof body.sampleRate !== "number" || !Number.isInteger(body.sampleRate) || !SAMPLE_RATES.has(body.sampleRate)) {
    throw new LocalDictationError("invalid_audio", "Ungültige Abtastrate.");
  }
  const bytes = Buffer.from(body.audioBase64, "base64");
  if (!bytes.length || bytes.length > MAX_AUDIO_BYTES || bytes.length % 2 !== 0) throw new LocalDictationError("invalid_audio", "Audiodaten fehlen oder sind zu groß.");
  return { audioBase64: body.audioBase64, sampleRate: body.sampleRate };
}

export function isOfflineModelPath(file: string): boolean {
  if (!file || file.includes("\0") || !path.isAbsolute(file)) return false;
  if (file.startsWith("\\\\") || file.startsWith("//")) return false;
  return true;
}

function resourcesWhisperDir(): string | null {
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  return resources ? path.join(resources, "models", "whisper") : null;
}

function findBundledWhisper(dir: string, exists: (file: string) => boolean): WhisperPaths | null {
  if (!dir || !isOfflineModelPath(path.resolve(dir))) return null;
  const binaries = process.platform === "win32" ? WINDOWS_BINARIES : UNIX_BINARIES;
  const bin = binaries.map((name) => path.join(dir, name)).find((file) => isOfflineModelPath(file) && exists(file));
  const model = MODEL_FILES.map((name) => path.join(dir, name)).find((file) => isOfflineModelPath(file) && exists(file));
  return bin && model ? { bin, model } : null;
}

export function resolveWhisperPaths(env: NodeJS.ProcessEnv, modelDir: string, exists: (file: string) => boolean): WhisperPaths | null {
  const explicitBin = env.AUTOMATON_WHISPER_BIN?.trim();
  const explicitModel = env.AUTOMATON_WHISPER_MODEL?.trim();
  if (explicitBin || explicitModel) {
    if (!explicitBin || !explicitModel || !isOfflineModelPath(explicitBin) || !isOfflineModelPath(explicitModel) || !exists(explicitBin) || !exists(explicitModel)) return null;
    return { bin: explicitBin, model: explicitModel };
  }
  const dirs = [env.AUTOMATON_WHISPER_DIR, resourcesWhisperDir(), modelDir].filter((dir): dir is string => Boolean(dir));
  for (const dir of dirs) {
    const found = findBundledWhisper(dir, exists);
    if (found) return found;
  }
  return null;
}

export function whisperCppArguments(modelPath: string, wavPath: string): string[] {
  return ["-m", modelPath, "-f", wavPath, "-l", "de", "-nt", "-np", "-ng"];
}

export function pcm16leToWav(pcm: Buffer, sampleRate: number): Buffer {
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

export class WhisperCppTranscriber implements LocalTranscriber {
  private readonly paths: WhisperPaths;
  private readonly run: (request: WhisperProcessRequest) => Promise<string>;
  constructor(paths: WhisperPaths, run: (request: WhisperProcessRequest) => Promise<string>) {
    this.paths = paths;
    this.run = run;
  }
  available(): boolean {
    return true;
  }
  describe(): LocalEngineStatus {
    return { engine: "whisper.cpp", ready: true, reason: "Lokales Whisper-Modell ist eingebunden. Die Erkennung bleibt auf diesem Rechner." };
  }
  async transcribe(request: LocalTranscriptRequest): Promise<string> {
    if (request.sampleRate !== 16000) throw new LocalDictationError("invalid_audio", "Das lokale Modell erwartet 16 kHz Mono-PCM.");
    const pcm = Buffer.from(request.audioBase64, "base64");
    const text = (await this.run({ bin: this.paths.bin, model: this.paths.model, wav: pcm16leToWav(pcm, 16000) })).replace(/\s+/g, " ").trim();
    if (!text) throw new LocalDictationError("failed", "Keine Sprache erkannt.");
    return text;
  }
}

export function createLocalTranscriber(options: { env: NodeJS.ProcessEnv; modelDir: string; exists: (file: string) => boolean; run?: (request: WhisperProcessRequest) => Promise<string> }): LocalTranscriber {
  const paths = resolveWhisperPaths(options.env, options.modelDir, options.exists);
  if (!paths || !options.run) return new UnconfiguredLocalTranscriber();
  return new WhisperCppTranscriber(paths, options.run);
}

export async function runWhisperCpp(request: WhisperProcessRequest): Promise<string> {
  if (!isOfflineModelPath(request.bin) || !isOfflineModelPath(request.model)) throw new LocalDictationError("not_configured", NOT_CONFIGURED);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-whisper-"));
  const wavPath = path.join(dir, "speech.wav");
  try {
    fs.writeFileSync(wavPath, request.wav);
    return await new Promise<string>((resolve, reject) => {
      let stdout = "";
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (error?: LocalDictationError, text?: string) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (error) reject(error);
        else resolve(text ?? "");
      };
      const child = spawn(request.bin, whisperCppArguments(request.model, wavPath), { cwd: path.dirname(request.bin), shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      timer = setTimeout(() => { child.kill(); finish(new LocalDictationError("failed", "Die lokale Transkription hat zu lange gedauert.")); }, 30_000);
      child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); if (stdout.length > 20_000) child.kill(); });
      child.stderr.on("data", () => undefined);
      child.on("error", () => finish(new LocalDictationError("failed", "Das lokale Whisper-Programm konnte nicht gestartet werden.")));
      child.on("close", (code) => finish(code === 0 ? undefined : new LocalDictationError("failed", "Die lokale Transkription ist fehlgeschlagen."), stdout));
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
