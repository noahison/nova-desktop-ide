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
// Sample rates other than 16 kHz are resampled locally before the WAV is written.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type LocalTranscriptRequest = {
  audioBase64: string;
  sampleRate: number;
};

/** Why a partially present local engine is unusable. Absent when nothing is installed at all. */
export type WhisperIssue = "missing_binary" | "missing_model" | "invalid_override" | "removed";

export type LocalEngineStatus = {
  engine: "whisper.cpp";
  ready: boolean;
  reason: string;
  issue?: WhisperIssue;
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
  platform: NodeJS.Platform;
  /** Local Whisper capture is shipped for Windows. Other platforms get an explicit notice. */
  windowsOnly: boolean;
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
const ISSUE_REASONS: Record<WhisperIssue, string> = {
  missing_binary: "Ein Whisper-Modell ist vorhanden, aber das Programm whisper-cli fehlt. Die lokale Spracherkennung ist deaktiviert.",
  missing_model: "Das Programm whisper-cli ist vorhanden, aber keine Modelldatei (ggml-*.bin). Die lokale Spracherkennung ist deaktiviert.",
  invalid_override: "AUTOMATON_WHISPER_BIN und AUTOMATON_WHISPER_MODEL müssen beide auf vorhandene lokale Dateien zeigen.",
  removed: "Die lokalen Whisper-Dateien wurden seit dem Start entfernt oder verschoben.",
};
const MODEL_FILES = ["ggml-tiny-q5_1.bin", "ggml-tiny.bin", "ggml-base-q5_1.bin", "ggml-small.bin"];
const WINDOWS_BINARIES = ["whisper-cli.exe", "main.exe"];
const UNIX_BINARIES = ["whisper-cli", "main"];
/** A stuck whisper-cli (ggml load / DLL resolve) must not hold the overlay open. */
export const TRANSCRIBE_TIMEOUT_MS = 15_000;
/** If the process exits but its pipes never close, return with the output already received. */
const EXIT_GRACE_MS = 1_000;
const MAX_STDOUT_CHARS = 20_000;
const MAX_STDERR_CHARS = 4_000;
/** Windows STATUS_DLL_NOT_FOUND — process dies before stderr is useful. */
export const STATUS_DLL_NOT_FOUND = 0xc0000135;
/** whisper.cpp diagnostics for a missing, truncated or incompatible ggml model. */
const MODEL_FAILURE = /failed to load model|invalid model|bad magic|not a valid|failed to initialize whisper context/i;
/** Loader and runtime failures that mean whisper-cli will not produce a transcript. */
const DLL_FAILURE = /SDL2\.dll|sdl2\.dll|ggml[-a-z0-9_]*\.dll|vcomp140\.dll|msvcp140\.dll|vcruntime140(?:_1)?\.dll|specified module could not be found|could not be located in the dynamic link library|failed to load (?:the )?(?:shared )?(?:library|dll)|SDL_Init failed/i;
const DLL_USER_MESSAGE = "Die lokale Transkription wurde durch eine fehlende oder blockierende Bibliothek (ggml, OpenMP/VCOMP oder MSVC-Runtime) abgebrochen.";

export type LocalDictationCode = "not_configured" | "invalid_audio" | "failed" | "model_invalid" | "storage" | "dictation_timeout" | "transcription_failed";

export class LocalDictationError extends Error {
  readonly code: LocalDictationCode;
  constructor(code: LocalDictationCode, message: string) {
    super(message);
    this.name = "LocalDictationError";
    this.code = code;
  }
}

export function dictationHttpStatus(code: LocalDictationCode): number {
  if (code === "invalid_audio") return 400;
  if (code === "not_configured") return 501;
  return 500;
}

export class UnconfiguredLocalTranscriber implements LocalTranscriber {
  constructor(private readonly issue?: WhisperIssue) {}
  available(): boolean {
    return false;
  }
  describe(): LocalEngineStatus {
    if (!this.issue) return { engine: "whisper.cpp", ready: false, reason: NOT_CONFIGURED };
    return { engine: "whisper.cpp", ready: false, reason: ISSUE_REASONS[this.issue], issue: this.issue };
  }
  async transcribe(_request: LocalTranscriptRequest): Promise<string> {
    throw new LocalDictationError("not_configured", this.describe().reason);
  }
}

export function dictationCapability(transcriber: LocalTranscriber): DictationCapability {
  return {
    webSpeech: "renderer",
    webSpeechNote: "Die Web Speech API läuft im Fenster ohne API-Schlüssel der App. Chromium kontaktiert dafür einen externen Sprachdienst und bricht hinter Firewall oder VPN ab.",
    local: transcriber.describe(),
    platform: process.platform,
    windowsOnly: process.platform !== "win32",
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

function findBundledWhisper(dir: string, exists: (file: string) => boolean): { bin?: string; model?: string } {
  if (!dir || !isOfflineModelPath(path.resolve(dir))) return {};
  const binaries = process.platform === "win32" ? WINDOWS_BINARIES : UNIX_BINARIES;
  const bin = binaries.map((name) => path.join(dir, name)).find((file) => isOfflineModelPath(file) && exists(file));
  const model = MODEL_FILES.map((name) => path.join(dir, name)).find((file) => isOfflineModelPath(file) && exists(file));
  return { bin, model };
}

/** Locates whisper.cpp and a model, and explains what is missing for a partial installation. */
export function inspectWhisperSetup(env: NodeJS.ProcessEnv, modelDir: string, exists: (file: string) => boolean): { paths: WhisperPaths | null; issue?: WhisperIssue } {
  const explicitBin = env.AUTOMATON_WHISPER_BIN?.trim();
  const explicitModel = env.AUTOMATON_WHISPER_MODEL?.trim();
  if (explicitBin || explicitModel) {
    if (!explicitBin || !explicitModel || !isOfflineModelPath(explicitBin) || !isOfflineModelPath(explicitModel) || !exists(explicitBin) || !exists(explicitModel)) return { paths: null, issue: "invalid_override" };
    return { paths: { bin: explicitBin, model: explicitModel } };
  }
  const dirs = [env.AUTOMATON_WHISPER_DIR, resourcesWhisperDir(), modelDir].filter((dir): dir is string => Boolean(dir));
  let sawBinary = false, sawModel = false;
  for (const dir of dirs) {
    const found = findBundledWhisper(dir, exists);
    if (found.bin && found.model) return { paths: { bin: found.bin, model: found.model } };
    sawBinary ||= Boolean(found.bin);
    sawModel ||= Boolean(found.model);
  }
  if (sawBinary) return { paths: null, issue: "missing_model" };
  if (sawModel) return { paths: null, issue: "missing_binary" };
  return { paths: null };
}

export function resolveWhisperPaths(env: NodeJS.ProcessEnv, modelDir: string, exists: (file: string) => boolean): WhisperPaths | null {
  return inspectWhisperSetup(env, modelDir, exists).paths;
}

export function whisperCppArguments(modelPath: string, wavPath: string): string[] {
  return ["-m", modelPath, "-f", wavPath, "-l", "de", "-nt", "-np", "-ng"];
}

/** Linear window resample of mono PCM16LE. Output is always little-endian signed 16-bit. */
export function resamplePcm16le(pcm: Buffer, fromRate: number, toRate: number): Buffer {
  if (fromRate === toRate) return pcm;
  if (pcm.length % 2 !== 0 || fromRate <= 0 || toRate <= 0) {
    throw new LocalDictationError("invalid_audio", "Audiodaten können nicht neu abgetastet werden.");
  }
  const inputSamples = pcm.length / 2;
  const outputSamples = Math.max(0, Math.floor((inputSamples * toRate) / fromRate));
  const out = Buffer.alloc(outputSamples * 2);
  const ratio = fromRate / toRate;
  for (let index = 0; index < outputSamples; index += 1) {
    const start = Math.min(inputSamples - 1, Math.floor(index * ratio));
    const end = Math.min(inputSamples, Math.max(start + 1, Math.floor((index + 1) * ratio)));
    let sum = 0;
    for (let cursor = start; cursor < end; cursor += 1) sum += pcm.readInt16LE(cursor * 2);
    const average = Math.round(sum / Math.max(1, end - start));
    out.writeInt16LE(Math.max(-32768, Math.min(32767, average)), index * 2);
  }
  return out;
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
  private readonly exists: (file: string) => boolean;
  constructor(paths: WhisperPaths, run: (request: WhisperProcessRequest) => Promise<string>, exists: (file: string) => boolean = fs.existsSync) {
    this.paths = paths;
    this.run = run;
    this.exists = exists;
  }
  /** Re-checked on every use: the files may be removed while the app is running. */
  available(): boolean {
    return this.exists(this.paths.bin) && this.exists(this.paths.model);
  }
  describe(): LocalEngineStatus {
    if (!this.available()) return { engine: "whisper.cpp", ready: false, reason: ISSUE_REASONS.removed, issue: "removed" };
    return { engine: "whisper.cpp", ready: true, reason: "Lokales Whisper-Modell ist eingebunden. Die Erkennung bleibt auf diesem Rechner." };
  }
  async transcribe(request: LocalTranscriptRequest): Promise<string> {
    if (!SAMPLE_RATES.has(request.sampleRate)) throw new LocalDictationError("invalid_audio", "Das lokale Modell erwartet 16 kHz Mono-PCM.");
    if (!this.available()) throw new LocalDictationError("not_configured", ISSUE_REASONS.removed);
    const pcm = Buffer.from(request.audioBase64, "base64");
    const at16k = resamplePcm16le(pcm, request.sampleRate, 16000);
    const raw = (await this.run({ bin: this.paths.bin, model: this.paths.model, wav: pcm16leToWav(at16k, 16000) })).replace(/\s+/g, " ").trim();
    const text = /^\[?\s*BLANK_AUDIO\s*\]?$/i.test(raw) || /^\[?\s*Silence\s*\]?$/i.test(raw) ? "" : raw;
    if (!text) throw new LocalDictationError("failed", "Keine Sprache erkannt.");
    return text;
  }
}

export function createLocalTranscriber(options: { env: NodeJS.ProcessEnv; modelDir: string; exists: (file: string) => boolean; run?: (request: WhisperProcessRequest) => Promise<string> }): LocalTranscriber {
  const setup = inspectWhisperSetup(options.env, options.modelDir, options.exists);
  if (!setup.paths || !options.run) return new UnconfiguredLocalTranscriber(setup.issue);
  return new WhisperCppTranscriber(setup.paths, options.run, options.exists);
}

/** Normalize Node's signed Windows exit codes to an unsigned NTSTATUS-style value. */
export function unsignedExitCode(code: number | null | undefined): number | null {
  if (code == null || !Number.isFinite(code)) return null;
  return code < 0 ? code + 0x100000000 : code;
}

export function formatWhisperExitCode(code: number | null | undefined): string {
  if (code == null) return "null";
  const unsigned = unsignedExitCode(code) ?? 0;
  return `${code} (0x${unsigned.toString(16).toUpperCase()})`;
}

export function isDllNotFoundExit(code: number | null | undefined): boolean {
  return unsignedExitCode(code) === STATUS_DLL_NOT_FOUND;
}

/** A model or DLL failure visible on stderr. Undefined when the text is only a warning. */
function fatalWhisperStderr(stderr: string): LocalDictationError | undefined {
  if (MODEL_FAILURE.test(stderr)) return new LocalDictationError("model_invalid", "Die Whisper-Modelldatei ist beschädigt oder passt nicht zu diesem Programm.");
  if (DLL_FAILURE.test(stderr)) return new LocalDictationError("transcription_failed", DLL_USER_MESSAGE);
  return undefined;
}

/** Maps a non-zero whisper.cpp exit to a user-facing error. Raw stderr is logged, never returned. */
export function classifyWhisperExit(stderr: string, outputOverflow: boolean, exitCode: number | null = null): LocalDictationError {
  if (outputOverflow) return new LocalDictationError("failed", "Die Aufnahme ist zu lang für die lokale Transkription.");
  if (isDllNotFoundExit(exitCode)) return new LocalDictationError("transcription_failed", DLL_USER_MESSAGE);
  return fatalWhisperStderr(stderr) ?? new LocalDictationError("transcription_failed", "Die lokale Transkription ist fehlgeschlagen.");
}

export type WhisperDiagnosticContext = {
  reason: string;
  bin?: string;
  cwd?: string;
  exitCode?: number | null;
  stderr?: string;
};

function logWhisperDiagnostic(context: WhisperDiagnosticContext): void {
  try {
    const snippet = (context.stderr ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(-800);
    const parts = [
      `[dictation] ${context.reason}`,
      context.bin ? `bin=${context.bin}` : "",
      context.cwd ? `cwd=${context.cwd}` : "",
      context.exitCode !== undefined ? `exit=${formatWhisperExitCode(context.exitCode)}` : "",
      snippet ? `stderr=${snippet}` : "stderr=(empty)",
    ].filter(Boolean);
    console.error(parts.join(" | "));
  } catch { /* a broken log pipe must not keep the overlay open */ }
}

function spawnFailure(error: NodeJS.ErrnoException): LocalDictationError {
  if (error.code === "ENOENT") return new LocalDictationError("not_configured", ISSUE_REASONS.removed);
  if (error.code === "EACCES" || error.code === "EPERM") return new LocalDictationError("failed", "Das lokale Whisper-Programm darf nicht ausgeführt werden. Bitte Berechtigungen prüfen.");
  return new LocalDictationError("failed", "Das lokale Whisper-Programm konnte nicht gestartet werden.");
}

type WhisperStdio = { on(event: "data", listener: (chunk: Buffer) => void): void; destroy?: () => void } | null;

export type WhisperChild = {
  pid?: number;
  stdout: WhisperStdio;
  stderr: WhisperStdio;
  kill: (signal?: NodeJS.Signals | number) => boolean;
  on(event: "error", listener: (error: NodeJS.ErrnoException) => void): void;
  on(event: "exit", listener: (code: number | null) => void): void;
  on(event: "close", listener: (code: number | null) => void): void;
};

export type WhisperSpawn = (
  bin: string,
  args: readonly string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv; shell: false; windowsHide: true; stdio: ["ignore", "pipe", "pipe"] },
) => WhisperChild;

export type WhisperRunOptions = {
  timeoutMs?: number;
  /** Test double. Production uses `node:child_process` spawn and may kill the process tree. */
  spawnProcess?: WhisperSpawn;
};

/** Writes the WAV, flushes it, and closes the handle before whisper-cli is allowed to open it. */
function writeTemporaryWav(wav: Buffer): { dir: string; wavPath: string } {
  let dir = "";
  let handle: number | undefined;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-whisper-"));
    const wavPath = path.join(dir, "speech.wav");
    handle = fs.openSync(wavPath, "w");
    let offset = 0;
    while (offset < wav.length) {
      const written = fs.writeSync(handle, wav, offset, wav.length - offset);
      if (written <= 0) throw new Error("short write");
      offset += written;
    }
    fs.fsyncSync(handle);
    fs.closeSync(handle);
    handle = undefined;
    if (fs.statSync(wavPath).size !== wav.length) throw new Error("incomplete wav");
    return { dir, wavPath };
  } catch (error) {
    if (handle !== undefined) {
      try { fs.closeSync(handle); } catch { /* the handle may already be closed */ }
    }
    if (dir) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp cleanup is best-effort */ }
    }
    if (error instanceof LocalDictationError) throw error;
    throw new LocalDictationError("storage", "Die Aufnahme konnte nicht zwischengespeichert werden. Bitte freien Speicherplatz prüfen.");
  }
}

function stopWhisperProcess(child: WhisperChild, killTree: boolean): void {
  try { child.kill(); } catch { /* the process may already be gone */ }
  try { child.stdout?.destroy?.(); } catch { /* the pipe may already be closed */ }
  try { child.stderr?.destroy?.(); } catch { /* the pipe may already be closed */ }
  if (!killTree || process.platform !== "win32" || typeof child.pid !== "number") return;
  try {
    const killer = spawn("taskkill", ["/F", "/T", "/PID", String(child.pid)], { windowsHide: true, stdio: "ignore" });
    killer.unref();
    killer.on("error", () => undefined);
  } catch { /* taskkill is only a backstop for a stuck loader */ }
}

export async function runWhisperCpp(request: WhisperProcessRequest, options: WhisperRunOptions = {}): Promise<string> {
  if (!isOfflineModelPath(request.bin) || !isOfflineModelPath(request.model)) throw new LocalDictationError("not_configured", NOT_CONFIGURED);
  const timeoutMs = options.timeoutMs ?? TRANSCRIBE_TIMEOUT_MS;
  const spawnProcess: WhisperSpawn = options.spawnProcess ?? (spawn as unknown as WhisperSpawn);
  const killTree = options.spawnProcess === undefined;
  const binDir = path.dirname(request.bin);
  const { dir, wavPath } = writeTemporaryWav(request.wav);
  try {
    return await new Promise<string>((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      let overflow = false;
      let settled = false;
      let exitCode: number | null = null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let exitTimer: ReturnType<typeof setTimeout> | undefined;
      const finish = (error?: LocalDictationError, text?: string) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (exitTimer) clearTimeout(exitTimer);
        if (error) {
          logWhisperDiagnostic({
            reason: error.code === "dictation_timeout"
              ? "whisper-cli produced no transcript before the timeout; process stopped"
              : "whisper-cli failed",
            bin: request.bin,
            cwd: binDir,
            exitCode,
            stderr,
          });
          reject(error);
        } else resolve(text ?? "");
      };
      let child: WhisperChild;
      try {
        const spawnEnv = {
          ...process.env,
          // Ensure ggml/whisper/MSVC DLLs resolve next to whisper-cli.exe even if cwd alone is insufficient.
          PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
        };
        child = spawnProcess(request.bin, whisperCppArguments(request.model, wavPath), {
          cwd: binDir,
          env: spawnEnv,
          shell: false,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (error) {
        finish(spawnFailure(error as NodeJS.ErrnoException));
        return;
      }
      const failFromStderr = (): boolean => {
        const fatal = fatalWhisperStderr(stderr);
        if (!fatal) return false;
        stopWhisperProcess(child, killTree);
        finish(fatal);
        return true;
      };
      timer = setTimeout(() => {
        stopWhisperProcess(child, killTree);
        finish(new LocalDictationError("dictation_timeout", "Die lokale Transkription hat zu lange gedauert."));
      }, timeoutMs);
      if (!child.stdout || !child.stderr) {
        stopWhisperProcess(child, killTree);
        finish(new LocalDictationError("transcription_failed", "Die lokale Transkription ist fehlgeschlagen."));
        return;
      }
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
        if (stdout.length > MAX_STDOUT_CHARS) {
          overflow = true;
          stopWhisperProcess(child, killTree);
        }
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr = (stderr + chunk.toString("utf8")).slice(-MAX_STDERR_CHARS);
        failFromStderr();
      });
      child.on("error", (error: NodeJS.ErrnoException) => finish(spawnFailure(error)));
      child.on("exit", (code) => {
        exitCode = code;
        if (settled) return;
        exitTimer = setTimeout(() => {
          stopWhisperProcess(child, false);
          finish(exitCode === 0 && !overflow ? undefined : classifyWhisperExit(stderr, overflow, exitCode), stdout);
        }, EXIT_GRACE_MS);
      });
      child.on("close", (code) => {
        const status = code ?? exitCode;
        exitCode = status;
        finish(status === 0 && !overflow ? undefined : classifyWhisperExit(stderr, overflow, status), stdout);
      });
    });
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* the OS cleans its temp directory */ }
  }
}
