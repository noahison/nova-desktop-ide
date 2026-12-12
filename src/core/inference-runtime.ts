import path from "node:path";

/**
 * Pure rules for the two desktop inference modes.
 * Local and BYOK never fail over into each other; a running task keeps the
 * mode it started with until it finishes.
 */

export type InferenceMode = "local" | "byok";
export type ByokProviderId = "openai" | "anthropic" | "openrouter" | "custom";

export const BYOK_PROVIDER_IDS: readonly ByokProviderId[] = ["openai", "anthropic", "openrouter", "custom"];

export type InferenceFailureCode =
  | "session_locked"
  | "cross_mode_forbidden"
  | "model_not_ready"
  | "runtime_unavailable"
  | "runtime_unhealthy"
  | "missing_binary"
  | "download_failed"
  | "checksum_mismatch"
  | "insufficient_hardware"
  | "missing_avx2"
  | "no_tool_model";

const FAILURE_MESSAGES: Record<InferenceFailureCode, string> = {
  session_locked: "Eine laufende Aufgabe behält ihren Anbieter, bis sie fertig ist. Es wurde nicht gewechselt.",
  cross_mode_forbidden: "Ein Wechsel des Anbieters ohne ausdrückliche Entscheidung ist gesperrt. Es wurde keine Anfrage an den anderen Anbieter gesendet.",
  model_not_ready: "Das lokale Modell ist noch nicht bereit. Es wurde kein Cloud-Anbieter kontaktiert.",
  runtime_unavailable: "Die lokale Inferenz-Engine ist nicht erreichbar. Es wurde kein Cloud-Anbieter kontaktiert.",
  runtime_unhealthy: "Die lokale Inferenz-Engine antwortet nicht. Es wurde kein Cloud-Anbieter kontaktiert.",
  missing_binary: "Die lokale Inferenz-Engine fehlt in dieser Installation. Es wurde kein Cloud-Anbieter kontaktiert.",
  download_failed: "Das lokale Modell konnte nicht geladen werden. Der Download kann fortgesetzt werden. Es wurde kein Cloud-Anbieter kontaktiert.",
  checksum_mismatch: "Die Prüfsumme des lokalen Modells stimmt nicht. Die Datei wurde verworfen. Es wurde kein Cloud-Anbieter kontaktiert.",
  insufficient_hardware: "RAM oder freier Speicher reichen für ein lokales Modell nicht. Es wurde kein Cloud-Anbieter kontaktiert.",
  missing_avx2: "Dieser Prozessor meldet kein AVX2 und keine passende GPU. Es wurde kein Cloud-Anbieter kontaktiert.",
  no_tool_model: "Das gewählte lokale Modell unterstützt keine Werkzeugaufrufe. Es wurde kein Cloud-Anbieter kontaktiert.",
};

export class InferenceRuntimeError extends Error {
  constructor(readonly code: InferenceFailureCode, message = FAILURE_MESSAGES[code]) {
    super(message);
    this.name = "InferenceRuntimeError";
  }
}

/** Appends a technical sidecar detail to the user-facing German failure text. */
export function withInferenceDetail(code: InferenceFailureCode, detail?: string | null): InferenceRuntimeError {
  const base = FAILURE_MESSAGES[code];
  const extra = typeof detail === "string" ? detail.trim() : "";
  return new InferenceRuntimeError(code, extra ? `${base} ${extra}` : base);
}

export function isInferenceMode(value: unknown): value is InferenceMode {
  return value === "local" || value === "byok";
}

export function isByokProvider(value: unknown): value is ByokProviderId {
  return value === "openai" || value === "anthropic" || value === "openrouter" || value === "custom";
}

/** Active work keeps its mode. A second acquire of the other mode is rejected. */
export class InferenceSessionGate {
  private holders = 0;
  private locked: InferenceMode | null = null;

  get active(): boolean { return this.holders > 0; }
  get activeCount(): number { return this.holders; }
  get mode(): InferenceMode | null { return this.locked; }

  acquire(mode: InferenceMode): () => void {
    if (this.locked && this.locked !== mode) throw new InferenceRuntimeError("session_locked");
    this.holders += 1;
    this.locked = mode;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holders -= 1;
      if (this.holders === 0) this.locked = null;
    };
  }
}

/** Local failures stay local. BYOK failures stay on BYOK. */
export function refuseCrossModeFailover(active: InferenceMode, attempted: InferenceMode): void {
  if (active !== attempted) throw new InferenceRuntimeError("cross_mode_forbidden");
}

export interface ByokPreset {
  baseURL: string;
  model: string;
}

export const BYOK_PRESETS: Record<Exclude<ByokProviderId, "custom">, ByokPreset> = {
  openai: { baseURL: "https://api.openai.com/v1", model: "gpt-4o" },
  anthropic: { baseURL: "https://api.anthropic.com/v1", model: "claude-3-5-sonnet-latest" },
  openrouter: { baseURL: "https://openrouter.ai/api/v1", model: "openrouter/free" },
};

/** Anthropic's OpenAI-compatible endpoint needs this pinned version header. */
export function byokHeaders(provider: ByokProviderId | null, baseURL: string | undefined): Record<string, string> | undefined {
  if (provider !== "anthropic" || !baseURL) return undefined;
  try {
    if (new URL(baseURL).hostname.toLowerCase() !== "api.anthropic.com") return undefined;
  } catch {
    return undefined;
  }
  return { "anthropic-version": "2023-06-01" };
}

export function isLoopbackBaseUrl(value: string): boolean {
  let parsed: URL;
  try { parsed = new URL(value); } catch { return false; }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
  const host = parsed.hostname.toLowerCase();
  return parsed.protocol === "http:" && (host === "127.0.0.1" || host === "localhost" || host === "[::1]");
}

export function isModelFileName(value: string): boolean {
  return /^[A-Za-z0-9._-]{1,160}$/.test(value) && value.endsWith(".gguf") && !value.includes("..");
}

export function isDownloadUrl(raw: string): boolean {
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return false; }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
  if (parsed.protocol === "https:") return true;
  const host = parsed.hostname.toLowerCase();
  return parsed.protocol === "http:" && (host === "127.0.0.1" || host === "localhost");
}

export function isSha256(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

/** A single GGUF stays under this size. Larger files are refused before they fill the disk. */
export const MAX_MODEL_BYTES = 48 * 1024 * 1024 * 1024;

/** Absolute path of one `.gguf` file. The caller still has to check that the file is inside an allowed folder. */
export function isAbsoluteModelPath(value: string | undefined): value is string {
  if (!value || value.length > 1024 || value.includes("\0")) return false;
  if (!value.toLowerCase().endsWith(".gguf")) return false;
  return path.isAbsolute(value);
}

export function sameSha256(actual: string, expected: string): boolean {
  return isSha256(actual) && actual === expected.toLowerCase();
}

export type ResumeAction = "restart" | "append" | "verify";

/** How a partial download continues. A file larger than the catalog entry is discarded. */
export function resumeOffset(partialBytes: number, totalBytes: number): ResumeAction {
  if (!Number.isFinite(partialBytes) || partialBytes <= 0 || partialBytes > totalBytes) return "restart";
  if (partialBytes === totalBytes) return "verify";
  return "append";
}

export type GpuBackend = "cuda" | "metal" | "none";

/** `auto` follows free memory. `gpu` keeps the model on CUDA or Metal when that GPU exists. `off` forces the CPU. */
export type GpuPreference = "auto" | "gpu" | "off";

export interface HardwareProfile {
  ramBytes: number;
  vramBytes: number | null;
  cpuCores: number;
  avx2: boolean;
  arch: string;
  freeDiskBytes: number;
  /** `unavailable` means the flag read failed; selection may still try a CPU build. */
  instructionProbe: "ok" | "unavailable";
  cpuModel?: string;
  gpuName?: string | null;
  /** NVIDIA driver accepted a CUDA compute-capability query. */
  cuda?: boolean;
  /** This Mac is Apple Silicon, so Metal is the local GPU path. */
  metal?: boolean;
  gpuBackend?: GpuBackend;
}

export interface LocalModelSpec {
  id: string;
  label: string;
  fileName: string;
  url: string;
  bytes: number;
  sha256: string;
  supportsTools: boolean;
  contextTokens: number;
  minRamBytes: number;
  /** Used when a discrete GPU is present. `null` means CPU memory decides. */
  minVramBytes: number | null;
  minCpuCores: number;
  /** `false` keeps the model available without making it the automatic choice. */
  autoSelect?: boolean;
  /** Set when the weights already live outside the download folder. */
  absolutePath?: string;
}

export type SelectionReason = "selected" | "insufficient_ram" | "insufficient_disk" | "missing_avx2" | "no_tool_model";

export interface ModelSelection {
  model: LocalModelSpec | null;
  reason: SelectionReason;
}

export interface LocalModelOption {
  id: string;
  label: string;
  bytes: number;
  fits: boolean;
  recommended: boolean;
}

const DISK_MARGIN_BYTES = 256 * 1024 * 1024;
const GB = 1024 * 1024 * 1024;

/**
 * Tool-capable Qwen2.5 Instruct GGUF builds. The 3B file is the official
 * Qwen quant (single file, embedded tool chat template). The 7B file is
 * Bartowski's single-file Q4_K_M of the same instruct model. llama-server
 * must be started with `--jinja` so that template is applied.
 * Checksums are the Hugging Face LFS oids (SHA-256 of the file bytes).
 */
export const LOCAL_MODEL_CATALOG: readonly LocalModelSpec[] = [
  {
    id: "qwen2.5-3b-instruct",
    label: "Qwen2.5 3B Instruct Q4_K_M",
    fileName: "qwen2.5-3b-instruct-q4_k_m.gguf",
    url: "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf",
    bytes: 2_104_932_768,
    sha256: "626b4a6678b86442240e33df819e00132d3ba7dddfe1cdc4fbb18e0a9615c62d",
    supportsTools: true,
    contextTokens: 8192,
    minRamBytes: 6 * GB,
    minVramBytes: null,
    minCpuCores: 2,
  },
  {
    id: "qwen2.5-7b-instruct",
    label: "Qwen2.5 7B Instruct Q4_K_M",
    fileName: "Qwen2.5-7B-Instruct-Q4_K_M.gguf",
    url: "https://huggingface.co/bartowski/Qwen2.5-7B-Instruct-GGUF/resolve/main/Qwen2.5-7B-Instruct-Q4_K_M.gguf",
    bytes: 4_683_074_240,
    sha256: "65b8fcd92af6b4fefa935c625d1ac27ea29dcb6ee14589c55a8f115ceaaa1423",
    supportsTools: true,
    contextTokens: 8192,
    minRamBytes: 16 * GB,
    minVramBytes: 8 * GB,
    minCpuCores: 8,
  },
];

export function cpuSupportsAvx2(flags: string): boolean {
  return /(^|[\s,])avx2($|[\s,])/i.test(flags);
}

function diskFits(profile: HardwareProfile, model: LocalModelSpec): boolean {
  return profile.freeDiskBytes >= model.bytes + DISK_MARGIN_BYTES;
}

function cpuCanRun(profile: HardwareProfile): boolean {
  if (profile.avx2 || profile.arch === "arm64") return true;
  return profile.instructionProbe === "unavailable" && (profile.arch === "x64" || profile.arch === "arm64");
}

function fits(profile: HardwareProfile, model: LocalModelSpec): boolean {
  if (!model.supportsTools || !diskFits(profile, model)) return false;
  const gpu = model.minVramBytes !== null && profile.vramBytes !== null && profile.vramBytes >= model.minVramBytes && profile.ramBytes >= 8 * GB;
  if (gpu) return true;
  if (!cpuCanRun(profile)) return false;
  return profile.ramBytes >= model.minRamBytes && profile.cpuCores >= model.minCpuCores;
}

/**
 * Picks the largest tool-capable quant the machine can hold, and otherwise
 * the smallest one that still fits. Nothing is selected when no entry fits.
 */
export function selectLocalModel(profile: HardwareProfile, catalog: readonly LocalModelSpec[]): ModelSelection {
  const usable = usableModels(catalog).filter((model) => model.autoSelect !== false);
  if (usable.length === 0) return { model: null, reason: "no_tool_model" };
  const ordered = [...usable].sort((a, b) => a.bytes - b.bytes);
  const eligible = ordered.filter((model) => fits(profile, model));
  if (eligible.length > 0) return { model: eligible[eligible.length - 1] ?? null, reason: "selected" };
  const toolModels = ordered;
  const anyDisk = toolModels.some((model) => diskFits(profile, model));
  if (!anyDisk) return { model: null, reason: "insufficient_disk" };
  if (!cpuCanRun(profile) && !(profile.vramBytes !== null && profile.vramBytes >= 4 * GB)) return { model: null, reason: "missing_avx2" };
  return { model: null, reason: "insufficient_ram" };
}

export function assertToolCapable(model: LocalModelSpec): void {
  if (!model.supportsTools) throw new InferenceRuntimeError("no_tool_model");
}

function modelSourceOk(model: LocalModelSpec): boolean {
  if (model.absolutePath && isAbsoluteModelPath(model.absolutePath)) return true;
  return isDownloadUrl(model.url);
}

function usableModels(catalog: readonly LocalModelSpec[]): LocalModelSpec[] {
  return catalog.filter((model) => model.supportsTools && isModelFileName(model.fileName) && isSha256(model.sha256) && modelSourceOk(model));
}

/** Every installable local model, with whether this machine can run it. */
export function localModelOptions(profile: HardwareProfile, catalog: readonly LocalModelSpec[]): LocalModelOption[] {
  const recommended = selectLocalModel(profile, catalog).model?.id ?? null;
  return usableModels(catalog)
    .map((model) => ({
      id: model.id,
      label: model.label,
      bytes: model.bytes,
      fits: fits(profile, model),
      recommended: model.id === recommended,
    }))
    .sort((a, b) => b.bytes - a.bytes);
}

/** A stored choice is used when that file still fits. An unknown id falls back to the automatic pick. */
export function resolveLocalSelection(profile: HardwareProfile, catalog: readonly LocalModelSpec[], modelId: string | null): ModelSelection {
  if (!modelId) return selectLocalModel(profile, catalog);
  const model = usableModels(catalog).find((item) => item.id === modelId);
  if (!model) return selectLocalModel(profile, catalog);
  if (fits(profile, model)) return { model, reason: "selected" };
  if (!diskFits(profile, model)) return { model: null, reason: "insufficient_disk" };
  if (!cpuCanRun(profile) && !(profile.vramBytes !== null && profile.vramBytes >= 4 * GB)) return { model: null, reason: "missing_avx2" };
  return { model: null, reason: "insufficient_ram" };
}

export function isGpuPreference(value: unknown): value is GpuPreference {
  return value === "auto" || value === "gpu" || value === "off";
}

/** Older installs stored a layer count. A positive count means the GPU was requested. */
export function normalizeGpuPreference(value: unknown): GpuPreference {
  if (isGpuPreference(value)) return value;
  if (typeof value === "number" && Number.isInteger(value)) return value > 0 ? "gpu" : "off";
  return "auto";
}

export function gpuBackendOf(profile: Pick<HardwareProfile, "cuda" | "metal" | "gpuBackend">): GpuBackend {
  if (profile.gpuBackend === "cuda" || profile.gpuBackend === "metal" || profile.gpuBackend === "none") return profile.gpuBackend;
  if (profile.cuda) return "cuda";
  if (profile.metal) return "metal";
  return "none";
}

/**
 * Blocks to pass as `-ngl`. A 7B-class GGUF (about 3.5–6 GB) uses 33, which
 * covers a 32-layer model plus the output layer. Smaller and larger files use
 * the matching class size.
 */
export function nominalGpuLayers(modelBytes: number): number {
  if (!Number.isFinite(modelBytes) || modelBytes <= 0) return 0;
  if (modelBytes >= 12 * GB) return 64;
  if (modelBytes >= 6 * GB) return 48;
  if (modelBytes >= 3.5 * GB) return 33;
  if (modelBytes >= 1.2 * GB) return 36;
  return 24;
}

/** Leave about 5% of accelerator memory for the OS and the display. */
const VRAM_RESERVE_RATIO = 0.05;
const MIN_GPU_OFFLOAD_BYTES = GB;
/** llama-server treats this as "every layer that fits", not a 33-layer cap. */
export const FULL_GPU_LAYERS = 999;

function acceleratorMemory(backend: GpuBackend, vramBytes: number | null, ramBytes: number | null): number | null {
  if (vramBytes !== null && vramBytes > 0) return vramBytes;
  if (backend === "metal" && ramBytes !== null && ramBytes > 0) return ramBytes;
  return null;
}

function gpuHeadroom(pool: number): number {
  return Math.max(64 * 1024 * 1024, Math.floor(pool * VRAM_RESERVE_RATIO));
}

/**
 * Signal for the llama-server launch. `0` stays on the CPU (`--fit off`).
 * Any positive count tells the sidecar to fill the GPU with `--fit on` and a
 * 5% `--fit-target`. A measured VRAM pool counts as a GPU even when the probe
 * could not classify CUDA or Metal (the Windows package is Vulkan).
 * `off` and a machine with no accelerator stay at 0. `gpu` asks for every layer.
 * `auto` does the same when 95% of the pool can hold the file.
 */
export function recommendGpuLayers(input: {
  backend: GpuBackend;
  vramBytes: number | null;
  ramBytes?: number | null;
  modelBytes: number;
  preference?: GpuPreference;
}): number {
  const preference = input.preference ?? "auto";
  if (preference === "off") return 0;
  const pool = acceleratorMemory(input.backend, input.vramBytes, input.ramBytes ?? null);
  if (input.backend === "none" && pool === null) return 0;
  if (preference === "gpu") return FULL_GPU_LAYERS;
  const capacity = nominalGpuLayers(input.modelBytes);
  if (capacity === 0) return 0;
  if (pool === null) return input.backend === "metal" ? FULL_GPU_LAYERS : 0;
  const usable = pool - gpuHeadroom(pool);
  if (usable < MIN_GPU_OFFLOAD_BYTES) return 0;
  if (usable >= input.modelBytes) return FULL_GPU_LAYERS;
  const partial = Math.floor(capacity * (usable / input.modelBytes));
  if (partial < 4) return 0;
  return Math.min(capacity, partial);
}
