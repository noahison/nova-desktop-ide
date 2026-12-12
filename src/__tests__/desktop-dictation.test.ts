import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createDesktopServer } from "../desktop-server.js";
import { EventEmitter } from "node:events";
import { LocalDictationError, pcm16leToWav, resolveWhisperPaths, runWhisperCpp, UnconfiguredLocalTranscriber, WhisperCppTranscriber, whisperCppArguments, type LocalTranscriptRequest, type LocalTranscriber, type WhisperChild, type WhisperSpawn } from "../desktop-dictation.js";
import type { createLocalOpenRouterProvider } from "../local-provider.js";

const token = "c".repeat(64);
const dirs: string[] = [];
let server: Server | undefined;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function launch(localTranscriber?: LocalTranscriber) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-dictation-"));
  dirs.push(dir);
  delete process.env.AUTOMATON_WHISPER_BIN; delete process.env.AUTOMATON_WHISPER_MODEL; delete process.env.AUTOMATON_WHISPER_DIR;
  const providerFactory = vi.fn(() => { throw new Error("provider called"); }) as unknown as typeof createLocalOpenRouterProvider;
  server = createDesktopServer(token, { dataDir: dir, providerFactory, ...(localTranscriber ? { localTranscriber } : {}) });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const root = `${origin}/${token}/api`;
  const request = (route: string, method = "GET", body?: unknown, customOrigin = origin) => fetch(root + route, method === "GET" ? {} : { method, headers: { origin: customOrigin, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  return { request, providerFactory };
}

describe("local dictation interface", () => {
  it("reports the renderer speech API and an unconfigured local model", async () => {
    const engine = new UnconfiguredLocalTranscriber();
    expect(engine.available()).toBe(false);
    await expect(engine.transcribe({ audioBase64: "AAAA", sampleRate: 16000 })).rejects.toBeInstanceOf(LocalDictationError);
    const { request, providerFactory } = await launch();
    expect(await (await request("/dictation")).json()).toEqual({
      webSpeech: "renderer",
      webSpeechNote: expect.stringContaining("Firewall"),
      local: { engine: "whisper.cpp", ready: false, reason: expect.stringContaining("nicht enthalten") },
      platform: process.platform,
      windowsOnly: process.platform !== "win32",
    });
    const audio = Buffer.alloc(20_000, 1).toString("base64");
    const blocked = await request("/dictation/transcribe", "POST", { audioBase64: audio, sampleRate: 16000 });
    expect(blocked.status).toBe(501);
    expect(await blocked.json()).toMatchObject({ code: "not_configured" });
    expect((await request("/dictation/transcribe", "POST", { audioBase64: audio, sampleRate: 16000 }, "https://attacker.invalid")).status).toBe(403);
    expect((await request("/dictation/transcribe", "POST", { audioBase64: audio, sampleRate: 123 })).status).toBe(400);
    expect(providerFactory).not.toHaveBeenCalled();
  });

  it("returns text from an injected local transcriber and never calls a provider", async () => {
    const seen: LocalTranscriptRequest[] = [];
    const localTranscriber: LocalTranscriber = {
      available: () => true,
      describe: () => ({ engine: "whisper.cpp", ready: true, reason: "Testmodell" }),
      transcribe: async (request) => { seen.push(request); return "  Prüfe neue Dateien  "; },
    };
    const { request, providerFactory } = await launch(localTranscriber);
    const audio = Buffer.alloc(4, 1).toString("base64");
    const response = await request("/dictation/transcribe", "POST", { audioBase64: audio, sampleRate: 16000, extra: true });
    expect(response.status).toBe(400);
    const ok = await request("/dictation/transcribe", "POST", { audioBase64: audio, sampleRate: 16000 });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ text: "Prüfe neue Dateien" });
    expect(seen).toEqual([{ audioBase64: audio, sampleRate: 16000 }]);
    expect(await (await request("/dictation")).json()).toMatchObject({ local: { ready: true } });
    expect(providerFactory).not.toHaveBeenCalled();
  });

  it("builds a local whisper.cpp request and ignores network paths", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-whisper-paths-"));
    dirs.push(dir);
    const bin = path.join(dir, "whisper-cli.exe");
    const model = path.join(dir, "ggml-small.bin");
    fs.writeFileSync(bin, ""); fs.writeFileSync(model, "");
    expect(resolveWhisperPaths({ AUTOMATON_WHISPER_BIN: "https://example.invalid/whisper" }, dir, () => true)).toBeNull();
    expect(resolveWhisperPaths({ AUTOMATON_WHISPER_BIN: "\\\\server\\share\\whisper.exe", AUTOMATON_WHISPER_MODEL: model }, dir, fs.existsSync)).toBeNull();
    expect(resolveWhisperPaths({ AUTOMATON_WHISPER_BIN: bin, AUTOMATON_WHISPER_MODEL: model }, dir, fs.existsSync)).toEqual({ bin, model });
    expect(whisperCppArguments(model, path.join(dir, "speech.wav"))).toEqual(["-m", model, "-f", path.join(dir, "speech.wav"), "-l", "de", "-nt", "-np", "-ng"]);
    const bundled = fs.mkdtempSync(path.join(os.tmpdir(), "nova-whisper-bundle-"));
    dirs.push(bundled);
    // Platform-native binary name: Linux CI looks for whisper-cli, Windows for whisper-cli.exe.
    const bundledBinName = process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli";
    const bundledBin = path.join(bundled, bundledBinName);
    const bundledModel = path.join(bundled, "ggml-tiny-q5_1.bin");
    fs.writeFileSync(bundledBin, "x"); fs.writeFileSync(bundledModel, "x");
    expect(resolveWhisperPaths({ AUTOMATON_WHISPER_DIR: bundled }, path.join(dir, "missing"), fs.existsSync)).toEqual({ bin: bundledBin, model: bundledModel });
    const resources = fs.mkdtempSync(path.join(os.tmpdir(), "nova-whisper-resources-"));
    dirs.push(resources);
    const resourceDir = path.join(resources, "models", "whisper");
    fs.mkdirSync(resourceDir, { recursive: true });
    const resourceBin = path.join(resourceDir, bundledBinName);
    const resourceModel = path.join(resourceDir, "ggml-tiny-q5_1.bin");
    fs.writeFileSync(resourceBin, "x"); fs.writeFileSync(resourceModel, "x");
    const previousResources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    Object.defineProperty(process, "resourcesPath", { value: resources, configurable: true });
    try {
      expect(resolveWhisperPaths({}, path.join(dir, "missing"), fs.existsSync)).toEqual({ bin: resourceBin, model: resourceModel });
    } finally {
      if (previousResources === undefined) delete (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
      else Object.defineProperty(process, "resourcesPath", { value: previousResources, configurable: true });
    }
    const wav = pcm16leToWav(Buffer.alloc(4, 1), 16000);
    expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wav.readUInt32LE(24)).toBe(16000);
    const calls: Buffer[] = [];
    const engine = new WhisperCppTranscriber({ bin, model }, async (request) => { calls.push(request.wav); return "Notiz"; });
    expect(await engine.transcribe({ audioBase64: Buffer.alloc(4, 1).toString("base64"), sampleRate: 8000 })).toBe("Notiz");
    expect(calls[0]?.readUInt32LE(24)).toBe(16000);
    expect(calls[0]?.readUInt32LE(40)).toBe(8);
    expect(await engine.transcribe({ audioBase64: Buffer.alloc(4, 1).toString("base64"), sampleRate: 16000 })).toBe("Notiz");
    expect(calls[1]?.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(engine.describe()).toMatchObject({ engine: "whisper.cpp", ready: true });
  });

  it("rejects a second local transcription while one is still running", async () => {
    let started = false;
    let release: (text: string) => void = () => undefined;
    const localTranscriber: LocalTranscriber = {
      available: () => true,
      describe: () => ({ engine: "whisper.cpp", ready: true, reason: "Testmodell" }),
      transcribe: () => new Promise<string>((resolve) => { started = true; release = resolve; }),
    };
    const { request } = await launch(localTranscriber);
    const audio = Buffer.alloc(4, 1).toString("base64");
    const first = request("/dictation/transcribe", "POST", { audioBase64: audio, sampleRate: 16000 });
    for (let attempt = 0; attempt < 20 && !started; attempt += 1) await new Promise((resolve) => setImmediate(resolve));
    expect(started).toBe(true);
    expect((await request("/dictation/transcribe", "POST", { audioBase64: audio, sampleRate: 16000 })).status).toBe(409);
    release("Hallo");
    expect(await (await first).json()).toEqual({ text: "Hallo" });
  });

  it("returns dictation_timeout so the overlay can close", async () => {
    const localTranscriber: LocalTranscriber = {
      available: () => true,
      describe: () => ({ engine: "whisper.cpp", ready: true, reason: "Testmodell" }),
      transcribe: async () => { throw new LocalDictationError("dictation_timeout", "Die lokale Transkription hat zu lange gedauert."); },
    };
    const { request } = await launch(localTranscriber);
    const audio = Buffer.alloc(4, 1).toString("base64");
    const response = await request("/dictation/transcribe", "POST", { audioBase64: audio, sampleRate: 16000 });
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ code: "dictation_timeout", error: expect.stringContaining("zu lange") });
  });
});

function hangingWhisper(): { child: EventEmitter & WhisperChild & { killed: boolean }; stdout: EventEmitter; stderr: EventEmitter } {
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  const child = new EventEmitter() as EventEmitter & WhisperChild & { killed: boolean };
  child.stdout = stdout as WhisperChild["stdout"];
  child.stderr = stderr as WhisperChild["stderr"];
  child.killed = false;
  child.kill = () => { child.killed = true; return true; };
  return { child, stdout, stderr };
}

describe("whisper-cli process", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  function paths() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nova-whisper-run-"));
    dirs.push(dir);
    const bin = path.join(dir, "whisper-cli.exe");
    const model = path.join(dir, "ggml-tiny.bin");
    fs.writeFileSync(bin, "");
    fs.writeFileSync(model, "");
    return { bin, model, wav: pcm16leToWav(Buffer.alloc(32, 7), 16000) };
  }

  it("flushes the wav and stops whisper-cli when it never returns a transcript", async () => {
    const { bin, model, wav } = paths();
    const { child } = hangingWhisper();
    let visible = 0;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pending = runWhisperCpp({ bin, model, wav }, {
      timeoutMs: 40,
      spawnProcess: ((_command, args) => {
        const wavPath = args[args.indexOf("-f") + 1] ?? "";
        const handle = fs.openSync(wavPath, "r");
        try { visible = fs.readFileSync(handle).length; } finally { fs.closeSync(handle); }
        return child;
      }) as WhisperSpawn,
    });
    await expect(pending).rejects.toMatchObject({ code: "dictation_timeout" });
    expect(visible).toBe(wav.length);
    expect(child.killed).toBe(true);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("whisper-cli produced no transcript"));
  });

  it("fails immediately when stderr shows a blocking DLL", async () => {
    const { bin, model, wav } = paths();
    const { child, stderr } = hangingWhisper();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const started = Date.now();
    const pending = runWhisperCpp({ bin, model, wav }, {
      timeoutMs: 5_000,
      spawnProcess: (() => {
        setImmediate(() => { stderr.emit("data", Buffer.from("The specified module could not be found: VCOMP140.DLL")); });
        return child;
      }) as WhisperSpawn,
    });
    await expect(pending).rejects.toMatchObject({ code: "transcription_failed" });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(child.killed).toBe(true);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/VCOMP140\.DLL|bin=/));
  });

  it("logs exit code hex, binary and cwd when whisper-cli dies with STATUS_DLL_NOT_FOUND", async () => {
    const { bin, model, wav } = paths();
    const { child } = hangingWhisper();
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let spawnedBin = "";
    const pending = runWhisperCpp({ bin, model, wav }, {
      spawnProcess: ((command, _args, options) => {
        spawnedBin = command;
        expect(options.cwd).toBe(path.dirname(bin));
        expect(options.env?.PATH?.startsWith(path.dirname(bin))).toBe(true);
        setImmediate(() => child.emit("close", -1073741515)); // 0xC0000135
        return child;
      }) as WhisperSpawn,
    });
    await expect(pending).rejects.toMatchObject({ code: "transcription_failed", message: expect.stringMatching(/Bibliothek|ggml|VCOMP|MSVC/i) });
    expect(spawnedBin).toBe(bin);
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining("0xC0000135"));
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining(`bin=${bin}`));
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining(`cwd=${path.dirname(bin)}`));
  });

  it("returns stdout when whisper-cli exits cleanly and keeps stderr off the result", async () => {
    const { bin, model, wav } = paths();
    const { child, stdout, stderr } = hangingWhisper();
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pending = runWhisperCpp({ bin, model, wav }, {
      spawnProcess: (() => {
        setImmediate(() => {
          stderr.emit("data", Buffer.from("whisper_init: loading model"));
          stdout.emit("data", Buffer.from("Neue Datei"));
          child.emit("close", 0);
        });
        return child;
      }) as WhisperSpawn,
    });
    await expect(pending).resolves.toBe("Neue Datei");
    expect(errorLog).not.toHaveBeenCalled();
  });
});
