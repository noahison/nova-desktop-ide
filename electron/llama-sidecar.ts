import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { cpuShare, hostCpuCores, readProcessCounters, readProcessVram } from "./process-meter.js";

export interface SidecarStatus {
  phase: "ready" | "stopped" | "missing_binary" | "unhealthy" | "starting";
  port: number | null;
  baseUrl: string | null;
  /** Technical cause for missing/unhealthy phases (resolved path, exit code, stderr). */
  detail?: string | null;
}

export type LlamaStdio = "ignore" | readonly ["ignore", "ignore", "pipe"];

export interface LlamaSpawn {
  (command: string, args: readonly string[], options: { cwd: string; env: NodeJS.ProcessEnv; stdio: LlamaStdio; windowsHide: boolean }): ChildProcess;
}

export interface LlamaSidecarDeps {
  spawn: LlamaSpawn;
  fetch: typeof fetch;
  allocatePort: () => Promise<number>;
  resolveBinary: () => string | null;
  allowed: (modelPath: string) => boolean;
  env: NodeJS.ProcessEnv;
  healthTimeoutMs?: number;
  pollMs?: number;
  platform?: NodeJS.Platform;
  log?: (report: LlamaBackendReport) => void;
}

/** Bundled layout: `resources/llama/<platform>-<arch>/llama-server[.exe]`, copied via electron-builder extraResources. */
export function llamaBinaryPath(options: { isPackaged: boolean; resourcesPath: string; appRoot: string; platform: NodeJS.Platform; arch: string }): string {
  const root = options.isPackaged ? path.join(options.resourcesPath, "llama") : path.join(options.appRoot, "resources", "llama");
  const name = options.platform === "win32" ? "llama-server.exe" : "llama-server";
  return path.join(root, `${options.platform}-${options.arch}`, name);
}

export function llamaServerFileName(platform: NodeJS.Platform): string {
  return platform === "win32" ? "llama-server.exe" : "llama-server";
}

const ENGINE_ARCHES = ["x64", "arm64", "ia32"];

/** Git LFS pointer stubs are ~100–200 bytes of ASCII and must never be spawned. */
export const GIT_LFS_POINTER_PREFIX = "version https://git-lfs.github.com/spec/v1";

/**
 * Modern win llama-server.exe is a thin PE stub (~10 KiB) that loads llama-server-impl.dll.
 * Anything smaller than 4 KiB is not a usable engine (LFS pointers are ~130 B).
 */
export const MIN_WINDOWS_ENGINE_BYTES = 4096;

/** Reads the first bytes of a candidate engine and reports why it is unusable. */
export function engineBinaryIssue(file: string, platform: NodeJS.Platform = process.platform): string | null {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return `keine reguläre Datei: ${file}`;
    if (stat.size <= 0) return `leere Datei: ${file}`;
    const head = Buffer.alloc(Math.min(256, stat.size));
    const fd = fs.openSync(file, "r");
    try {
      fs.readSync(fd, head, 0, head.length, 0);
    } finally {
      fs.closeSync(fd);
    }
    if (head.toString("utf8").startsWith(GIT_LFS_POINTER_PREFIX)) {
      return `Git-LFS-Pointer statt Binary (${stat.size} Bytes): ${file}`;
    }
    const isWinExe = platform === "win32" && path.basename(file).toLowerCase().endsWith(".exe");
    if (isWinExe) {
      if (stat.size < MIN_WINDOWS_ENGINE_BYTES) return `PE zu klein (${stat.size} Bytes, Minimum ${MIN_WINDOWS_ENGINE_BYTES}): ${file}`;
      if (head[0] !== 0x4d || head[1] !== 0x5a) return `kein PE/MZ-Header: ${file}`;
      return null;
    }
    if (platform === "win32") {
      return (stat.mode & 0o111) !== 0 ? null : `keine Ausführungsbits: ${file}`;
    }
    return (stat.mode & 0o111) !== 0 ? null : `keine Ausführungsbits: ${file}`;
  } catch (error) {
    return `unlesbar: ${file} (${error instanceof Error ? error.message : "error"})`;
  }
}

/**
 * A regular, non-empty engine file that is not a Git LFS pointer.
 * Windows `.exe` must be a PE (MZ) of at least {@link MIN_WINDOWS_ENGINE_BYTES}.
 * Other platforms need an execute bit. A copied empty placeholder never qualifies.
 */
export function isExecutableFile(file: string, platform: NodeJS.Platform = process.platform): boolean {
  return engineBinaryIssue(file, platform) === null;
}

/** Gives a non-empty Unix engine file its execute bit when the copy did not keep it. */
export function isEngineBinary(file: string, platform: NodeJS.Platform = process.platform): boolean {
  if (isExecutableFile(file, platform)) return true;
  if (platform === "win32") return false;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size <= 0 || !/^llama-server$/i.test(path.basename(file))) return false;
    fs.chmodSync(file, stat.mode | 0o755);
  } catch {
    return false;
  }
  return isExecutableFile(file, platform);
}

function engineNames(platform: NodeJS.Platform): string[] {
  return platform === "win32" ? ["llama-server.exe", "llama-server"] : ["llama-server"];
}

function archesFor(arch: string): string[] {
  return [arch, ...ENGINE_ARCHES.filter((item) => item !== arch)];
}

function addCandidate(candidates: string[], seen: Set<string>, file: string): void {
  const key = file.toLowerCase();
  if (seen.has(key)) return;
  seen.add(key);
  candidates.push(file);
}

/**
 * Installer and dev `resources/llama/` roots first, then each user-data directory.
 * The native `platform-arch` folder wins. Other architectures of the same OS are fallbacks.
 */
export function llamaBinaryCandidates(input: {
  resourcesLlamaRoot?: string;
  resourceRoots?: readonly string[];
  modelDirs?: readonly string[];
  platform: NodeJS.Platform;
  arch: string;
}): string[] {
  const roots = [
    ...(input.resourceRoots ?? []),
    ...(input.resourcesLlamaRoot ? [input.resourcesLlamaRoot] : []),
    ...(input.modelDirs ?? []),
  ];
  const names = engineNames(input.platform);
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const root of roots) {
    if (!root) continue;
    for (const arch of archesFor(input.arch)) {
      const folder = `${input.platform}-${arch}`;
      for (const name of names) {
        addCandidate(candidates, seen, path.join(root, folder, name));
        addCandidate(candidates, seen, path.join(root, "llama", folder, name));
      }
    }
    for (const name of names) {
      addCandidate(candidates, seen, path.join(root, name));
      addCandidate(candidates, seen, path.join(root, "llama", name));
    }
  }
  return candidates;
}

function targetRank(name: string, platform: string, arch: string): number {
  const folded = name.toLowerCase();
  if (folded === `${platform}-${arch}`) return 0;
  if (folded.startsWith(`${platform}-`)) return 1;
  return 9;
}

function engineFilesIn(dir: string, platform: NodeJS.Platform): string[] {
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names
    .filter((name) => /^llama-server(\.exe)?$/i.test(name))
    .sort((a, b) => {
      const exe = (name: string) => name.toLowerCase().endsWith(".exe");
      if (platform === "win32") return Number(exe(b)) - Number(exe(a));
      return Number(exe(a)) - Number(exe(b));
    })
    .map((name) => path.join(dir, name));
}

/** Case-insensitive lookup for a build folder whose name does not match `process.arch` exactly. */
function discoverEngineFiles(root: string, platform: NodeJS.Platform, arch: string): string[] {
  const found: string[] = [];
  const visit = (dir: string) => {
    let names: string[];
    try { names = fs.readdirSync(dir); } catch { return; }
    const folders = names
      .filter((name) => /^(win32|darwin|linux)-(x64|arm64|ia32)$/i.test(name) && name.toLowerCase().startsWith(platform))
      .sort((a, b) => targetRank(a, platform, arch) - targetRank(b, platform, arch));
    for (const folder of folders) found.push(...engineFilesIn(path.join(dir, folder), platform));
    found.push(...engineFilesIn(dir, platform));
  };
  visit(root);
  visit(path.join(root, "llama"));
  return found;
}

/** First candidate that exists and passes the engine check. A custom predicate skips the directory scan. */
export function resolveLlamaBinary(input: {
  resourcesLlamaRoot?: string;
  resourceRoots?: readonly string[];
  modelDirs?: readonly string[];
  platform: NodeJS.Platform;
  arch: string;
  executable?: (file: string) => boolean;
}): string | null {
  const executable = input.executable ?? ((file: string) => isEngineBinary(file, input.platform));
  const seen = new Set<string>();
  const consider = (file: string): string | null => {
    const key = file.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    return executable(file) ? file : null;
  };
  for (const candidate of llamaBinaryCandidates(input)) {
    const found = consider(candidate);
    if (found) return found;
  }
  if (input.executable) return null;
  const roots = [...(input.resourceRoots ?? []), ...(input.resourcesLlamaRoot ? [input.resourcesLlamaRoot] : []), ...(input.modelDirs ?? [])];
  for (const root of roots) {
    if (!root) continue;
    for (const candidate of discoverEngineFiles(root, input.platform, input.arch)) {
      const found = consider(candidate);
      if (found) return found;
    }
  }
  return null;
}

function uniqueDirs(dirs: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const dir of dirs) {
    if (!dir) continue;
    const key = path.resolve(dir);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(dir);
  }
  return unique;
}

/** Directories the user picked while importing a GGUF. Each entry is an absolute folder, never a drive root. */
export function readExtraModelRoots(dir: string): string[] {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dir, "extra-roots.json"), "utf8"));
    if (!Array.isArray(parsed)) return [];
    const roots: string[] = [];
    for (const entry of parsed) {
      if (typeof entry !== "string" || !path.isAbsolute(entry) || entry.includes("\0") || entry.length > 1024) continue;
      const resolved = path.resolve(entry);
      if (resolved === path.parse(resolved).root) continue;
      roots.push(resolved);
    }
    return roots;
  } catch {
    return [];
  }
}

export function modelRoots(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string[] {
  const roots = [path.join(home, ".nova", "models")];
  const extra = env.NOVA_MODELS_DIR;
  if (typeof extra === "string" && path.isAbsolute(extra)) roots.push(path.resolve(extra));
  return uniqueDirs([...roots, ...roots.flatMap((root) => readExtraModelRoots(root))]);
}

export function isAllowedModelFile(modelPath: string, roots: readonly string[]): boolean {
  if (!path.isAbsolute(modelPath) || modelPath.includes("\0") || !modelPath.toLowerCase().endsWith(".gguf")) return false;
  let real: string;
  try { real = fs.realpathSync(modelPath); } catch { return false; }
  return roots.some((root) => {
    const base = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
    const relative = path.relative(base, real);
    return relative.length > 0 && !relative.startsWith("..") && !path.isAbsolute(relative);
  });
}

export function allocateLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", () => reject(new Error("port")));
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const GPU_LAYER_LIMIT = 999;

/** `-ngl 0` keeps every layer on the CPU. Larger counts are capped so a bad value cannot request an unbounded offload. */
export function gpuLayerCount(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) return 0;
  return Math.min(GPU_LAYER_LIMIT, value);
}

/** Official Windows Cu12 build: CUDA backend plus the redistributable it imports. The driver supplies `nvcuda.dll`. */
export const WINDOWS_CUDA_RUNTIME_DLLS = ["ggml-cuda.dll", "cudart64_12.dll", "cublas64_12.dll", "cublasLt64_12.dll"] as const;

export const WINDOWS_VULKAN_RUNTIME_DLL = "ggml-vulkan.dll";

export type LlamaRunMode = "cuda" | "vulkan" | "metal" | "cpu" | "cpu-fallback";

export interface LlamaBackendReport {
  mode: LlamaRunMode;
  layers: number;
  missing: readonly string[];
  message: string;
}

/** `libggml-metal.dylib` and the versioned names shipped by the official Apple Silicon build. */
export function isMetalBackendFile(name: string): boolean {
  return /^(lib)?ggml-metal[\d.]*\.dylib$/i.test(name);
}

function runtimeFileReady(file: string, exists?: (file: string) => boolean): boolean {
  if (exists) return exists(file);
  try {
    const stat = fs.statSync(file);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

function directoryNames(dir: string, list?: (dir: string) => string[]): string[] {
  if (list) return list(dir);
  try { return fs.readdirSync(dir); } catch { return []; }
}

function backendReport(mode: LlamaRunMode, layers: number, binaryPath: string, missing: readonly string[]): LlamaBackendReport {
  const effectiveLayers = mode === "cpu-fallback" ? 0 : layers;
  const flag = `-ngl ${effectiveLayers}`;
  if (mode === "cpu-fallback") {
    const detail = missing.length > 0 ? `missing ${missing.join(", ")}` : "no GPU runtime for this platform";
    return { mode, layers: effectiveLayers, missing, message: `[llama-server] mode=cpu-fallback ${flag} warning=${detail}. No supported GPU runtime; inference stays on the CPU with ${flag}. binary=${binaryPath}` };
  }
  return { mode, layers: effectiveLayers, missing, message: `[llama-server] mode=${mode} ${flag} binary=${binaryPath}` };
}

/**
 * Reports CUDA, Metal, CPU, or a CPU fallback before `llama-server` is spawned.
 * A `cpu-fallback` report forces `layers` to 0 so `llama-server` is started with `-ngl 0`.
 */
export function assessLlamaBackend(input: {
  binaryPath: string;
  platform: NodeJS.Platform;
  requestedLayers: number;
  exists?: (file: string) => boolean;
  list?: (dir: string) => string[];
}): LlamaBackendReport {
  const layers = gpuLayerCount(input.requestedLayers);
  const directory = path.dirname(input.binaryPath);
  if (layers <= 0) return backendReport("cpu", 0, input.binaryPath, []);
  if (input.platform === "win32") {
    const missingCuda = WINDOWS_CUDA_RUNTIME_DLLS.filter((name) => !runtimeFileReady(path.join(directory, name), input.exists));
    if (missingCuda.length === 0) return backendReport("cuda", layers, input.binaryPath, []);
    if (runtimeFileReady(path.join(directory, WINDOWS_VULKAN_RUNTIME_DLL), input.exists)) {
      return backendReport("vulkan", layers, input.binaryPath, []);
    }
    return backendReport("cpu-fallback", layers, input.binaryPath, missingCuda);
  }
  if (input.platform === "darwin") {
    const names = directoryNames(directory, input.list).filter((name) => isMetalBackendFile(name));
    const present = names.length > 0 && (input.list !== undefined || names.some((name) => runtimeFileReady(path.join(directory, name))));
    return backendReport(present ? "metal" : "cpu-fallback", layers, input.binaryPath, present ? [] : ["libggml-metal.dylib"]);
  }
  return backendReport("cpu-fallback", layers, input.binaryPath, []);
}

export function defaultLlamaLog(report: LlamaBackendReport): void {
  if (report.mode === "cpu-fallback") console.warn(report.message);
  else console.info(report.message);
}

/**
 * MiB that `llama-server --fit` must leave free on the GPU.
 * The upstream default is 1024 MiB, which is a large idle buffer on an 8 GiB card.
 * Five percent of the measured pool is the small margin; unknown pools keep 256 MiB.
 * `--n-gpu-layers` must stay unset while fitting: llama.cpp aborts layer fitting
 * when that argument was set by the caller.
 */
export function vramFitTargetMiB(vramBytes: number | null | undefined): number {
  if (typeof vramBytes !== "number" || !Number.isFinite(vramBytes) || vramBytes < 512 * 1024 * 1024) return 256;
  return Math.max(128, Math.round((vramBytes * 0.05) / (1024 * 1024)));
}

export type GpuLaunchPlan =
  | { kind: "cpu" }
  | { kind: "fit"; targetMiB: number }
  | { kind: "ngl"; layers: number };

/**
 * Preferred GPU plan is llama.cpp `--fit` (~5% VRAM free via `--fit-target`).
 * Fallbacks use `--n-gpu-layers 999` (full offload), then fewer layers, then CPU.
 */
export function gpuLaunchPlans(gpuLayers?: number, vramBytes?: number | null): GpuLaunchPlan[] {
  const layers = gpuLayerCount(gpuLayers);
  if (layers <= 0) return [{ kind: "cpu" }];
  const plans: GpuLaunchPlan[] = [
    { kind: "fit", targetMiB: vramFitTargetMiB(vramBytes) },
    { kind: "ngl", layers: 999 },
  ];
  if (layers > 0 && layers < 999) plans.push({ kind: "ngl", layers });
  if (layers !== 33) plans.push({ kind: "ngl", layers: 33 });
  plans.push({ kind: "cpu" });
  return plans;
}

export function llamaLaunchArgs(
  port: number,
  modelPath: string,
  contextTokens: number,
  gpuLayers?: number,
  vramBytes?: number | null,
  plan?: GpuLaunchPlan,
): string[] {
  const context = Math.max(512, Math.min(32768, contextTokens));
  const base = ["--host", "127.0.0.1", "--port", String(port), "-m", modelPath, "-c", String(context), "--jinja"];
  const chosen = plan ?? gpuLaunchPlans(gpuLayers, vramBytes)[0]!;
  if (chosen.kind === "cpu") return [...base, "--fit", "off", "--n-gpu-layers", "0"];
  if (chosen.kind === "ngl") return [...base, "--fit", "off", "--n-gpu-layers", String(Math.max(0, Math.min(999, chosen.layers)))];
  return [...base, "--fit", "on", "--fit-target", String(chosen.targetMiB)];
}

function scrubbedEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (/key|token|secret|password|credential/i.test(key)) continue;
    env[key] = value;
  }
  return env;
}

function copyStatus(status: SidecarStatus): SidecarStatus {
  return { phase: status.phase, port: status.port, baseUrl: status.baseUrl, detail: status.detail ?? null };
}

function trimStderr(text: string, max = 800): string {
  const cleaned = text.replace(/\u0000/g, "").trim();
  if (cleaned.length <= max) return cleaned;
  return cleaned.slice(-max);
}

/** Explains why resolveBinary returned null: pointer stubs, tiny files, or empty search roots. */
export function describeMissingLlamaBinary(input: {
  resourceRoots?: readonly string[];
  resourcesLlamaRoot?: string;
  modelDirs?: readonly string[];
  platform: NodeJS.Platform;
  arch: string;
}): string {
  const seen = new Set<string>();
  for (const candidate of llamaBinaryCandidates(input)) {
    const key = candidate.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (!fs.existsSync(candidate)) continue;
    const issue = engineBinaryIssue(candidate, input.platform);
    if (issue) return issue;
  }
  const roots = [...(input.resourceRoots ?? []), ...(input.resourcesLlamaRoot ? [input.resourcesLlamaRoot] : []), ...(input.modelDirs ?? [])].filter(Boolean);
  return `kein gültiges llama-server Binary unter: ${roots.slice(0, 6).join(" | ") || "(keine Suchpfade)"}`;
}

export interface ModelFragmentScan {
  broken: string[];
  resumable: string[];
}

/** Same rules as `scanDownloadFragments` in the desktop backend. */
export function scanModelFragments(dir: string): ModelFragmentScan {
  const broken: string[] = [];
  const resumable: string[] = [];
  if (!dir) return { broken, resumable };
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return { broken, resumable }; }
  for (const name of names) {
    const file = path.join(dir, name);
    let stat: fs.Stats;
    try { stat = fs.statSync(file); } catch { continue; }
    if (!stat.isFile()) continue;
    const lower = name.toLowerCase();
    if (lower.endsWith(".crdownload") || lower.endsWith(".download") || lower.endsWith(".tmp")) {
      broken.push(name);
      continue;
    }
    if (lower.endsWith(".partial")) {
      if (stat.size <= 0) broken.push(name);
      else resumable.push(name);
      continue;
    }
    if (!lower.endsWith(".gguf")) continue;
    if (stat.size <= 0) {
      broken.push(name);
      continue;
    }
    try {
      const buf = Buffer.alloc(Math.min(80, stat.size));
      const fd = fs.openSync(file, "r");
      try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
      if (buf.toString("utf8").startsWith(GIT_LFS_POINTER_PREFIX)) broken.push(name);
    } catch {
      broken.push(name);
    }
  }
  return { broken, resumable };
}

export interface StartupHealth {
  ok: boolean;
  binaryOk: boolean;
  portFree: boolean;
  fragmentsOk: boolean;
  detail: string;
}

/**
 * Startup check: engine binary present and executable, a loopback port can be
 * bound, and the model folder has no broken download fragments.
 */
export async function assessStartupHealth(input: {
  binaryPath: string | null;
  binaryDetail?: string | null;
  modelsDir: string;
  allocatePort: () => Promise<number>;
}): Promise<StartupHealth> {
  const binaryOk = Boolean(input.binaryPath);
  const scan = scanModelFragments(input.modelsDir);
  let portFree = false;
  let portDetail = "";
  try {
    const port = await input.allocatePort();
    portFree = Number.isInteger(port) && port > 0 && port <= 65535;
    if (!portFree) portDetail = "Kein freier Loopback-Port.";
  } catch {
    portDetail = "Kein freier Loopback-Port.";
  }
  const parts = [
    binaryOk ? "" : (input.binaryDetail?.trim() || "llama-server fehlt oder ist nicht ausführbar."),
    portDetail,
    scan.broken.length > 0 ? `Fragmente: ${scan.broken.slice(0, 5).join(", ")}` : "",
  ].filter((part) => part.length > 0);
  return {
    ok: binaryOk && portFree && scan.broken.length === 0,
    binaryOk,
    portFree,
    fragmentsOk: scan.broken.length === 0,
    detail: parts.join(" "),
  };
}

export class LlamaSidecar {
  private child: ChildProcess | undefined;
  private status: SidecarStatus = { phase: "stopped", port: null, baseUrl: null, detail: null };
  private loadedPath = "";
  private loadedLayers = 0;
  private loadedFitMiB = 0;
  private cpuMark: { at: number; cpuSeconds: number } | null = null;
  private metricsAt = 0;
  private metricsValue: { cpuPercent: number | null; rssBytes: number | null; vramBytes: number | null } = { cpuPercent: null, rssBytes: null, vramBytes: null };
  private lastStderr = "";
  private lastExitCode: number | null = null;

  constructor(private readonly deps: LlamaSidecarDeps) {}

  current(): SidecarStatus { return copyStatus(this.status); }

  /** Binary, free loopback port, and model-folder fragments. Does not spawn llama-server. */
  async startupHealth(): Promise<StartupHealth> {
    const binary = this.deps.resolveBinary();
    const platform = this.deps.platform ?? process.platform;
    const detail = binary ? null : describeMissingLlamaBinary({
      resourceRoots: engineLayout().resourceRoots,
      modelDirs: engineLayout().modelDirs,
      platform,
      arch: process.arch,
    });
    return assessStartupHealth({
      binaryPath: binary,
      binaryDetail: detail,
      modelsDir: pathConfig.modelsDir,
      allocatePort: this.deps.allocatePort,
    });
  }

  /**
   * Looks up the engine without spawning it and without touching the network.
   * A running server is left alone; only an idle sidecar is marked missing.
   */
  inspect(): SidecarStatus {
    const binary = this.deps.resolveBinary();
    if (!binary) {
      if (this.status.phase !== "ready" && this.status.phase !== "starting") {
        const layout = engineLayout();
        const detail = describeMissingLlamaBinary({
          resourceRoots: layout.resourceRoots,
          modelDirs: layout.modelDirs,
          platform: this.deps.platform ?? process.platform,
          arch: process.arch,
        });
        this.status = { phase: "missing_binary", port: null, baseUrl: null, detail };
        console.error(`[llama-server] missing_binary ${detail}`);
      }
      return this.current();
    }
    if (this.status.phase === "missing_binary") this.status = { phase: "stopped", port: null, baseUrl: null, detail: null };
    return this.current();
  }

  /** Sampled at most every 1.5s. The first reading has no CPU percent because a rate needs two points. */
  async metrics(): Promise<{ cpuPercent: number | null; rssBytes: number | null; vramBytes: number | null }> {
    const now = Date.now();
    if (now - this.metricsAt < 1_500) return this.metricsValue;
    this.metricsAt = now;
    const pid = this.child?.pid;
    if (!pid) {
      this.cpuMark = null;
      this.metricsValue = { cpuPercent: null, rssBytes: null, vramBytes: null };
      return this.metricsValue;
    }
    const [counters, vramBytes] = await Promise.all([readProcessCounters(pid), readProcessVram(pid)]);
    if (!counters) {
      this.metricsValue = { cpuPercent: null, rssBytes: null, vramBytes };
      return this.metricsValue;
    }
    const cpuPercent = this.cpuMark ? cpuShare(counters.cpuSeconds - this.cpuMark.cpuSeconds, (now - this.cpuMark.at) / 1000, hostCpuCores()) : null;
    this.cpuMark = { at: now, cpuSeconds: counters.cpuSeconds };
    this.metricsValue = { cpuPercent, rssBytes: counters.rssBytes, vramBytes };
    return this.metricsValue;
  }

  async start(modelPath: string, contextTokens: number, gpuLayers?: number, vramBytes?: number | null): Promise<SidecarStatus> {
    const layers = gpuLayerCount(gpuLayers);
    if (!this.deps.allowed(modelPath)) {
      const detail = `Modellpfad nicht freigegeben: ${modelPath}`;
      this.status = { phase: "unhealthy", port: null, baseUrl: null, detail };
      console.error(`[llama-server] unhealthy ${detail}`);
      return this.current();
    }
    const binary = this.deps.resolveBinary();
    if (!binary) {
      const layout = engineLayout();
      const detail = describeMissingLlamaBinary({
        resourceRoots: layout.resourceRoots,
        modelDirs: layout.modelDirs,
        platform: this.deps.platform ?? process.platform,
        arch: process.arch,
      });
      this.status = { phase: "missing_binary", port: null, baseUrl: null, detail };
      console.error(`[llama-server] missing_binary ${detail}`);
      return this.current();
    }
    const report = assessLlamaBackend({ binaryPath: binary, platform: this.deps.platform ?? process.platform, requestedLayers: layers });
    const launchLayers = report.mode === "cpu-fallback" ? 0 : report.layers;
    const plans = gpuLaunchPlans(launchLayers, vramBytes);
    const fitMiB = launchLayers > 0 ? vramFitTargetMiB(vramBytes) : 0;
    if (this.child && this.loadedPath === modelPath && this.loadedLayers === launchLayers && this.loadedFitMiB === fitMiB && this.status.phase === "ready" && this.status.baseUrl) {
      if (await this.healthy(this.status.port ?? 0)) return this.current();
    }
    await this.stop();
    (this.deps.log ?? defaultLlamaLog)(report);
    let lastDetail = "";
    for (const plan of plans) {
      const port = await this.deps.allocatePort();
      if (!Number.isInteger(port) || port <= 0 || port > 65535) {
        this.status = { phase: "unhealthy", port: null, baseUrl: null, detail: "kein freier Loopback-Port" };
        return this.current();
      }
      this.status = { phase: "starting", port, baseUrl: null, detail: null };
      this.lastStderr = "";
      this.lastExitCode = null;
      const args = llamaLaunchArgs(port, modelPath, contextTokens, launchLayers, vramBytes, plan);
      const child = this.deps.spawn(binary, args, {
        cwd: path.dirname(binary),
        env: scrubbedEnv(this.deps.env),
        stdio: ["ignore", "ignore", "pipe"],
        windowsHide: true,
      });
      this.child = child;
      this.loadedPath = modelPath;
      this.loadedLayers = plan.kind === "ngl" ? plan.layers : plan.kind === "cpu" ? 0 : launchLayers;
      this.loadedFitMiB = plan.kind === "fit" ? plan.targetMiB : 0;
      let exited = false;
      const stderrChunks: Buffer[] = [];
      child.stderr?.on("data", (chunk: Buffer | string) => {
        stderrChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      child.once("exit", (code) => {
        exited = true;
        this.lastExitCode = typeof code === "number" ? code : null;
        this.lastStderr = trimStderr(Buffer.concat(stderrChunks).toString("utf8"));
        if (this.child === child) this.child = undefined;
      });
      child.once("error", (error) => {
        exited = true;
        this.lastStderr = trimStderr(`${this.lastStderr}\n${error instanceof Error ? error.message : String(error)}`.trim());
      });
      const ok = !exited && await this.waitHealthy(port);
      if (ok && !exited && this.child === child) {
        this.status = { phase: "ready", port, baseUrl: `http://127.0.0.1:${port}/v1`, detail: null };
        return this.current();
      }
      this.lastStderr = trimStderr(Buffer.concat(stderrChunks).toString("utf8") || this.lastStderr);
      lastDetail = [
        `Pfad=${binary}`,
        `cwd=${path.dirname(binary)}`,
        `plan=${plan.kind}`,
        `args=${args.join(" ")}`,
        this.lastExitCode !== null ? `Exit=${this.lastExitCode}` : "Exit=unbekannt/Timeout",
        this.lastStderr ? `stderr=${this.lastStderr}` : "stderr=(leer)",
      ].join("; ");
      console.warn(`[llama-server] start plan failed (${plan.kind}); trying fallback if available`);
      await this.stop();
    }
    console.error(`[llama-server] unhealthy ${lastDetail}`);
    this.status = { phase: "unhealthy", port: null, baseUrl: null, detail: lastDetail || "llama-server start failed" };
    return this.current();
  }

  async stop(): Promise<SidecarStatus> {
    const child = this.child;
    this.child = undefined;
    this.loadedPath = "";
    this.loadedLayers = 0;
    this.status = { phase: "stopped", port: null, baseUrl: null, detail: null };
    if (!child) return this.current();
    try { child.kill(); } catch { /* already gone */ }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* already gone */ }
        resolve();
      }, 2000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
    });
    return this.current();
  }

  private async healthy(port: number): Promise<boolean> {
    if (port <= 0) return false;
    try {
      const health = await this.deps.fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) });
      if (health.ok) return true;
    } catch { /* try models */ }
    try {
      const models = await this.deps.fetch(`http://127.0.0.1:${port}/v1/models`, { signal: AbortSignal.timeout(1000) });
      return models.ok;
    } catch {
      return false;
    }
  }

  private async waitHealthy(port: number): Promise<boolean> {
    const deadline = Date.now() + (this.deps.healthTimeoutMs ?? 90_000);
    const poll = this.deps.pollMs ?? 200;
    while (Date.now() < deadline) {
      if (!this.child) return false;
      if (await this.healthy(port)) return true;
      await new Promise((resolve) => setTimeout(resolve, poll));
    }
    return false;
  }
}

let shared: LlamaSidecar | undefined;
let pathConfig = {
  isPackaged: false,
  resourcesPath: "",
  appRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
  modelsDir: "",
  userData: "",
};

/** Called from the Electron main process before the backend starts. */
export function configureLlamaPaths(options: { isPackaged: boolean; resourcesPath: string; appRoot: string; modelsDir?: string; userData?: string }): void {
  pathConfig = {
    isPackaged: options.isPackaged,
    resourcesPath: options.resourcesPath,
    appRoot: options.appRoot,
    modelsDir: options.modelsDir ?? pathConfig.modelsDir,
    userData: options.userData ?? pathConfig.userData,
  };
}

function engineLayout(): { resourceRoots: string[]; modelDirs: string[] } {
  const resourceRoots = [
    pathConfig.resourcesPath ? path.join(pathConfig.resourcesPath, "llama") : "",
    pathConfig.appRoot ? path.join(pathConfig.appRoot, "resources", "llama") : "",
  ].filter((dir) => dir.length > 0);
  const userData = pathConfig.userData;
  const modelDirs = uniqueDirs([
    pathConfig.modelsDir,
    userData,
    userData ? path.join(userData, "models") : "",
    userData ? path.join(userData, "llama") : "",
    ...modelRoots(),
    path.join(os.homedir(), ".nova"),
  ]);
  return { resourceRoots, modelDirs };
}

export function sharedSidecar(deps?: LlamaSidecarDeps): LlamaSidecar {
  if (!shared) {
    shared = new LlamaSidecar(deps ?? {
      spawn: spawn as LlamaSpawn,
      fetch,
      allocatePort: allocateLoopbackPort,
      resolveBinary: () => {
        const layout = engineLayout();
        return resolveLlamaBinary({ resourceRoots: layout.resourceRoots, modelDirs: layout.modelDirs, platform: process.platform, arch: process.arch });
      },
      allowed: (modelPath) => isAllowedModelFile(modelPath, modelRoots()),
      env: process.env,
    });
  }
  return shared;
}

/** Logged once from the Electron main process before the window opens. */
export async function logStartupHealth(): Promise<void> {
  try {
    const health = await sharedSidecar().startupHealth();
    const line = `[nova] runtime-health binary=${health.binaryOk ? "ok" : "fail"} port=${health.portFree ? "ok" : "fail"} fragments=${health.fragmentsOk ? "ok" : "fail"}${health.detail ? ` ${health.detail}` : ""}`;
    if (health.ok) console.info(line);
    else console.error(line);
  } catch (error) {
    console.error(`[nova] runtime-health ${error instanceof Error ? error.message : "fehlgeschlagen"}`);
  }
}

export async function stopActiveSidecar(): Promise<void> {
  try {
    const { stopActiveColibriSidecar } = await import("./colibri-sidecar.js");
    await stopActiveColibriSidecar();
  } catch { /* optional */ }
  if (shared) await shared.stop();
}

export async function dispatchRuntimeRequest(
  operation: "start" | "stop" | "status" | "metrics" | "inspect",
  modelPath?: string,
  contextTokens?: number,
  gpuLayers?: number,
  vramBytes?: number | null,
  engine: "llama" | "colibri" = "llama",
): Promise<{ ok: boolean; result: SidecarStatus | { cpuPercent: number | null; rssBytes: number | null; vramBytes: number | null } }> {
  // Lazy import keeps llama module load independent of Colibri when unused.
  const { sharedColibriSidecar, stopActiveColibriSidecar } = await import("./colibri-sidecar.js");
  try {
    if (operation === "stop") {
      await stopActiveColibriSidecar();
      const status = await sharedSidecar().stop();
      return { ok: true, result: status };
    }
    if (engine === "colibri") {
      // Never leave llama bound on the same loopback when switching.
      await sharedSidecar().stop();
      const colibri = sharedColibriSidecar();
      if (operation === "metrics") return { ok: true, result: { cpuPercent: null, rssBytes: null, vramBytes: null } };
      if (operation === "inspect") return { ok: true, result: colibri.inspect() };
      if (operation === "status") return { ok: true, result: colibri.current() };
      const status = await colibri.start(modelPath ?? "", contextTokens ?? 8192);
      return { ok: status.phase === "ready", result: status };
    }
    await stopActiveColibriSidecar();
    const sidecar = sharedSidecar();
    if (operation === "metrics") return { ok: true, result: await sidecar.metrics() };
    if (operation === "inspect") return { ok: true, result: sidecar.inspect() };
    if (operation === "status") return { ok: true, result: sidecar.current() };
    const status = await sidecar.start(modelPath ?? "", contextTokens ?? 8192, gpuLayers, vramBytes);
    return { ok: status.phase === "ready", result: status };
  } catch {
    return { ok: false, result: { phase: "unhealthy", port: null, baseUrl: null } };
  }
}

/** Test hook. Production keeps one sidecar for the life of the main process. */
export function resetSharedSidecar(): void { shared = undefined; }
