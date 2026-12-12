import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  InferenceRuntimeError,
  InferenceSessionGate,
  LOCAL_MODEL_CATALOG,
  assertToolCapable,
  isInferenceMode,
  isLoopbackBaseUrl,
  gpuBackendOf,
  isGpuPreference,
  localModelOptions,
  nominalGpuLayers,
  normalizeGpuPreference,
  recommendGpuLayers,
  resolveLocalSelection,
  withInferenceDetail,
  type ByokProviderId,
  type GpuBackend,
  type GpuPreference,
  type HardwareProfile,
  type InferenceMode,
  type LocalModelOption,
  type LocalModelSpec,
  type ModelSelection,
  type SelectionReason,
} from "../../core/inference-runtime.js";
import { downloadSpeed, contextFillPercent, memoryPercent, tokensPerSecond, type DownloadRate } from "../../core/inference-metrics.js";
import { probeColibriStatus, type ColibriStatusView, type LocalEngineId } from "./colibri-status.js";
import { listManagedModels, removeManagedModel, type ManagedModelFile } from "./model-files.js";
import {
  assertDiskForDownload,
  colibriModelDir,
  downloadColibriCatalogModel,
  freeDiskGb,
  isColibriModelInstalled,
  loadColibriCatalog,
  type ColibriActivateResult,
  type ColibriCatalogResponse,
  type ColibriDownloadResult,
} from "./colibri-catalog.js";
import { defaultHardwareProbe, probeHardware, type HardwareProbeDeps } from "./hardware-probe.js";
import {
  cleanupColibriPartial,
  cleanupLlamaPartial,
  cleanupOrphanPartials,
} from "./download-cleanup.js";
import { downloadModel, downloadOpenModel, readVerified } from "./model-download.js";
import { buildRuntimeHealth, type RuntimeHealthReport } from "./runtime-health.js";
import {
  MODEL_SUGGESTIONS,
  buildImportedSpec,
  ggufNameFromUrl,
  installedPaths,
  mergeModelCatalog,
  readModelLibrary,
  scanModelFolder,
  sealLocalFile,
  searchHuggingFaceModels,
  writeModelLibrary,
  type ModelSuggestion,
  type ScannedModel,
} from "./model-library.js";

export interface LocalRuntimeStatus {
  phase: "ready" | "stopped" | "missing_binary" | "unhealthy" | "starting" | "unavailable";
  port: number | null;
  baseUrl: string | null;
  /** Optional technical cause (binary path, exit code, stderr) from the Electron sidecar. */
  detail?: string | null;
}

export interface RuntimeMetrics {
  cpuPercent: number | null;
  rssBytes: number | null;
  vramBytes: number | null;
}

export interface LocalRuntimeController {
  start(modelPath: string, contextTokens: number, gpuLayers?: number, vramBytes?: number | null): Promise<LocalRuntimeStatus>;
  stop(): Promise<LocalRuntimeStatus>;
  status(): Promise<LocalRuntimeStatus>;
  metrics?(): Promise<RuntimeMetrics>;
  /** Confirms the engine file is present and executable. Must not spawn it or open a socket. */
  inspect?(): Promise<LocalRuntimeStatus>;
}

export interface InferenceHost {
  dir: string;
  log(message: string): void;
  publicConfig(): Promise<{ hasApiKey: boolean; baseURL: string; model: string; localEngine?: "llama" | "colibri" }>;
  activateByok(input: { provider: ByokProviderId; apiKey?: string; baseURL: string; model: string }): Promise<unknown>;
  byokProvider(): ByokProviderId | null;
}

export type SetupChoice = "pending" | "accepted" | "later" | "declined";

export interface GpuStatus {
  backend: GpuBackend;
  preference: GpuPreference;
  /** Layers that the next `llama-server` start passes as `-ngl`. */
  layers: number;
  /** Full offload for the selected model. `0` when nothing is selected. */
  capacity: number;
}

export interface InferenceSnapshot {
  mode: InferenceMode;
  switchable: boolean;
  activeSessions: number;
  ollamaDetected: boolean;
  selectionReason: SelectionReason | null;
  hardware: HardwareProfile | null;
  gpu: GpuStatus;
  models: LocalModelOption[];
  setup: { choice: SetupChoice; prompt: boolean };
  model: {
    id: string;
    label: string;
    bytes: number;
    received: number;
    supportsTools: boolean;
    phase: "missing" | "downloading" | "verifying" | "ready" | "failed" | "paused" | "cancelled";
    error: string | null;
    speed: DownloadRate;
  } | null;
  runtime: { phase: LocalRuntimeStatus["phase"]; baseUrl: string | null; detail?: string | null };
  engine: { missing: boolean; message: string | null };
  /** Selected local backend (mirrors GET/POST /config.localEngine). Does not replace `engine`. */
  localEngine: LocalEngineId;
  /** Colibri readiness + hardware plan (always present for FE). */
  colibri: ColibriStatusView;
  /** Binary present, loopback port free, no broken download fragments. */
  runtimeHealth: RuntimeHealthReport;
  byok: { provider: ByokProviderId | null; hasKey: boolean; baseURL: string; model: string };
  /** Transient chat-pipeline activity for the hybrid working indicator (web search, etc.). */
  activity?: {
    phase: "idle" | "web_search" | "generating" | null;
    detail?: string | null;
    /** Number of web hits found during an active web_search (contract: activity.webResults). */
    webResults?: number | null;
  } | null;
}

export interface LocalMonitor {
  mode: InferenceMode;
  hardware: HardwareProfile | null;
  gpu: GpuStatus;
  model: { id: string; label: string; contextTokens: number } | null;
  process: RuntimeMetrics & { ramPercent: number | null; vramPercent: number | null };
  session: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    tokensPerSecond: number;
    contextTokens: number;
    contextPercent: number;
  };
}

type TransferPhase = "idle" | "downloading" | "verifying" | "failed" | "paused" | "cancelled";

const CANCEL_WAIT_MS = 12_000;

export function defaultModelsDir(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  const override = env.NOVA_MODELS_DIR;
  if (typeof override === "string" && path.isAbsolute(override)) return path.resolve(override);
  return path.join(home, ".nova", "models");
}

async function detectOllama(fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const response = await fetchImpl("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(300) });
    return response.ok;
  } catch {
    return false;
  }
}

type StoredRuntime = { mode: InferenceMode; setup: SetupChoice; gpu: GpuPreference; modelId: string | null };

function storedModelId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (/^[A-Za-z0-9._-]{1,80}$/.test(value)) return value;
  // Colibri MoE catalog selection (engine-scoped id).
  if (/^colibri:[A-Za-z0-9._-]{1,72}$/.test(value)) return value;
  return null;
}

function isSetupChoice(value: unknown): value is SetupChoice {
  return value === "pending" || value === "accepted" || value === "later" || value === "declined";
}

/** Remembers the chosen mode and the welcome decision. Never stores an API key. */
class ModeFile {
  private cached: StoredRuntime | null = null;

  constructor(private readonly file: string) {}

  private load(): StoredRuntime {
    if (this.cached) return this.cached;
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(this.file, "utf8"));
      const record = parsed && typeof parsed === "object" ? parsed as { mode?: unknown; setup?: unknown; gpu?: unknown; modelId?: unknown } : {};
      const mode = isInferenceMode(record.mode) ? record.mode : "byok";
      const setup = isSetupChoice(record.setup) ? record.setup : mode === "local" ? "accepted" : "pending";
      const gpu = normalizeGpuPreference(record.gpu);
      const modelId = storedModelId(record.modelId);
      this.cached = { mode, setup, gpu, modelId };
    } catch {
      this.cached = { mode: "byok", setup: "pending", gpu: "auto", modelId: null };
    }
    return this.cached;
  }

  read(): InferenceMode { return this.load().mode; }
  readSetup(): SetupChoice { return this.load().setup; }
  readGpu(): GpuPreference { return this.load().gpu; }
  readModel(): string | null { return this.load().modelId; }

  write(partial: Partial<StoredRuntime>): void {
    const current = this.load();
    const next: StoredRuntime = {
      mode: partial.mode ?? current.mode,
      setup: partial.setup ?? current.setup,
      gpu: partial.gpu ?? current.gpu,
      modelId: partial.modelId !== undefined ? partial.modelId : current.modelId,
    };
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = path.join(dir, `.inference-mode.${process.pid}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, this.file);
    this.cached = next;
  }
}

function failureMessage(reason: SelectionReason): string {
  if (reason === "missing_avx2") return new InferenceRuntimeError("missing_avx2").message;
  if (reason === "no_tool_model") return new InferenceRuntimeError("no_tool_model").message;
  if (reason === "insufficient_disk" || reason === "insufficient_ram") return new InferenceRuntimeError("insufficient_hardware").message;
  return new InferenceRuntimeError("model_not_ready").message;
}

/**
 * One place that owns the mode, the download and the session lock.
 * It never sends a local failure to a BYOK endpoint, or the reverse.
 */
export class InferenceCoordinator {
  private readonly gate = new InferenceSessionGate();
  private readonly modes: ModeFile;
  private readonly probe: HardwareProbeDeps;
  private readonly fetchImpl: typeof fetch;
  private readonly detect: () => Promise<boolean>;
  private hardware: HardwareProfile | null = null;
  private hardwareTask: Promise<void> | null = null;
  private selection: ModelSelection | null = null;
  private ollamaDetected = false;
  private ollamaTask: Promise<void> | null = null;
  private transferPhase: TransferPhase = "idle";
  private received = 0;
  private error: string | null = null;
  private task: Promise<void> | null = null;
  private starting: Promise<void> | null = null;
  private abort: AbortController | undefined;
  private cancelled = false;
  /** Bumped on every cancel so late child callbacks cannot revive a finished transfer. */
  private transferEpoch = 0;
  private runtime: InferenceSnapshot["runtime"] = { phase: "stopped", baseUrl: null };
  private chatActivity: NonNullable<InferenceSnapshot["activity"]> = { phase: "idle", detail: null, webResults: null };

  /** Updates the FE-visible chat activity phase (polled via GET /inference). */
  setChatActivity(
    phase: "idle" | "web_search" | "generating" | null,
    detail?: string | null,
    webResults?: number | null,
  ): void {
    const count = typeof webResults === "number" && Number.isFinite(webResults) && webResults >= 0
      ? Math.floor(webResults)
      : null;
    this.chatActivity = {
      phase: phase ?? "idle",
      detail: detail?.trim().slice(0, 160) || null,
      webResults: phase === "idle" || phase == null ? null : count,
    };
  }
  private samples: { at: number; bytes: number }[] = [];
  private silenced = false;
  private forcePrompt = false;
  private metricsCache: { at: number; value: RuntimeMetrics } | null = null;
  private sessionStats: LocalMonitor["session"] = { promptTokens: 0, completionTokens: 0, totalTokens: 0, tokensPerSecond: 0, contextTokens: 0, contextPercent: 0 };
  private library: LocalModelSpec[] = [];
  private pending: LocalModelSpec | null = null;
  private importing = false;
  /** Active Colibri MoE catalog selection (download progress surfaces via snapshot.model). */
  private colibriSelection: { id: string; label: string; bytes: number } | null = null;

  constructor(
    private readonly host: InferenceHost,
    private readonly modelsDir: string,
    private readonly controller: LocalRuntimeController | undefined,
    private readonly catalog: readonly LocalModelSpec[] = LOCAL_MODEL_CATALOG,
    probe?: HardwareProbeDeps,
    fetchImpl?: typeof fetch,
    detect?: () => Promise<boolean>,
  ) {
    this.modes = new ModeFile(path.join(host.dir, "inference-runtime.json"));
    this.probe = probe ?? defaultHardwareProbe();
    this.fetchImpl = fetchImpl ?? fetch;
    this.detect = detect ?? (() => detectOllama(this.fetchImpl));
    this.library = readModelLibrary(path.join(this.modelsDir, "library.json"));
    // Drop leftover .partial/.part and incomplete Colibri dirs from prior crashes/cancels.
    try {
      const orphans = cleanupOrphanPartials(this.modelsDir);
      if (orphans.removed.length > 0) {
        this.host.log(`Verwaiste Partial-Downloads entfernt (${orphans.removed.length}).`);
      }
    } catch {
      /* startup cleanup is best-effort */
    }
  }

  /** Delete incomplete bytes for the active selection. Never removes verified installs. */
  private cleanupActivePartials(reason: "cancel" | "error" | "restart"): void {
    try {
      if (this.colibriSelection) {
        const result = cleanupColibriPartial(this.modelsDir, this.colibriSelection.id);
        if (result.removed.length > 0) {
          this.host.log(`Colibri-Partial bereinigt (${reason}): ${this.colibriSelection.id}`);
        }
        return;
      }
      const model = this.selection?.model ?? this.pending;
      if (!model?.fileName) return;
      const result = cleanupLlamaPartial(this.modelsDir, model.fileName);
      if (result.removed.length > 0) {
        this.host.log(`GGUF-Partial bereinigt (${reason}): ${model.fileName}`);
      }
    } catch {
      /* cleanup failures must not block cancel */
    }
  }

  private knownModels(): readonly LocalModelSpec[] {
    return mergeModelCatalog(this.catalog, this.library);
  }

  private remember(spec: LocalModelSpec): void {
    this.library = [...this.library.filter((item) => item.id !== spec.id), spec];
    writeModelLibrary(path.join(this.modelsDir, "library.json"), this.library);
    this.selection = null;
  }

  suggestions(): readonly ModelSuggestion[] {
    return MODEL_SUGGESTIONS;
  }

  async searchModels(query: string): Promise<ModelSuggestion[]> {
    try { return await searchHuggingFaceModels(query, this.fetchImpl); }
    catch { return []; }
  }

  scanModels(directory: string): ScannedModel[] {
    return scanModelFolder(directory);
  }

  async importModelFile(filePath: string): Promise<void> {
    if (this.gate.active || this.importing) throw new InferenceRuntimeError("session_locked");
    this.importing = true;
    this.transferPhase = "verifying";
    this.error = null;
    try {
      const spec = await sealLocalFile(this.modelsDir, filePath, new Set(this.knownModels().map((model) => model.id)));
      this.remember(spec);
      this.pending = spec;
      this.selection = { model: spec, reason: "selected" };
      this.modes.write({ modelId: spec.id });
      this.transferPhase = "idle";
    } catch (error) {
      this.transferPhase = "failed";
      this.error = error instanceof InferenceRuntimeError ? error.message : new InferenceRuntimeError("download_failed").message;
      throw error instanceof InferenceRuntimeError ? error : new InferenceRuntimeError("download_failed");
    } finally {
      this.importing = false;
    }
  }

  async importModelUrl(url: string, label?: string): Promise<void> {
    if (this.gate.active || this.importing) throw new InferenceRuntimeError("session_locked");
    const fileName = ggufNameFromUrl(url);
    if (!fileName) throw new InferenceRuntimeError("download_failed");
    const storedName = this.catalog.some((model) => model.fileName === fileName) && fileName.length + 7 <= 160 ? `custom-${fileName}` : fileName;
    const suggestion = MODEL_SUGGESTIONS.find((item) => item.url === url);
    const taken = new Set(this.knownModels().map((model) => model.id));
    const preferred = suggestion && !taken.has(suggestion.id) ? suggestion.id : undefined;
    const cleanLabel = label?.replace(/[\u0000-\u001F]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    const placeholder = buildImportedSpec({
      id: preferred,
      label: cleanLabel || suggestion?.label,
      fileName: storedName,
      url,
      bytes: 1,
      sha256: "0".repeat(64),
      taken,
    });
    if (!placeholder) throw new InferenceRuntimeError("download_failed");
    this.importing = true;
    this.pending = placeholder;
    this.selection = { model: placeholder, reason: "selected" };
    this.transferPhase = "downloading";
    this.received = 0;
    this.error = null;
    this.samples = [];
    try {
      const saved = await downloadOpenModel(this.modelsDir, storedName, url, {
        fetch: this.fetchImpl,
        onProgress: (progress) => {
          this.received = progress.received;
          this.transferPhase = progress.phase === "verifying" ? "verifying" : "downloading";
          if (progress.total > 0 && this.pending?.id === placeholder.id) {
            this.pending = { ...this.pending, bytes: progress.total };
            this.selection = { model: this.pending, reason: "selected" };
          }
          this.samples.push({ at: Date.now(), bytes: progress.received });
          const cutoff = Date.now() - 10_000;
          if (this.samples.length > 40) this.samples = this.samples.filter((sample) => sample.at >= cutoff);
        },
      });
      const spec = buildImportedSpec({
        id: placeholder.id,
        label: placeholder.label,
        fileName: storedName,
        url,
        bytes: saved.bytes,
        sha256: saved.sha256,
        taken: new Set([...taken].filter((item) => item !== placeholder.id)),
      });
      if (!spec) throw new InferenceRuntimeError("download_failed");
      this.pending = null;
      this.remember(spec);
      this.transferPhase = "idle";
      this.received = saved.bytes;
    } catch (error) {
      this.pending = null;
      this.selection = null;
      this.transferPhase = "failed";
      this.error = error instanceof InferenceRuntimeError ? error.message : new InferenceRuntimeError("download_failed").message;
      throw error instanceof InferenceRuntimeError ? error : new InferenceRuntimeError("download_failed");
    } finally {
      this.importing = false;
      this.pending = null;
    }
  }

  mode(): InferenceMode { return this.modes.read(); }

  acquire(mode: InferenceMode): () => void { return this.gate.acquire(mode); }

  /** The welcome dialog decides the first download. This no longer selects local by itself. */
  adoptLocalIfUnconfigured(): void {}

  private promptVisible(): boolean {
    if (this.forcePrompt) return true;
    if (this.silenced) return false;
    const choice = this.modes.readSetup();
    return choice === "pending" || choice === "later";
  }

  async chooseSetup(choice: "install" | "later" | "decline" | "prompt"): Promise<SetupChoice> {
    if (this.gate.active) throw new InferenceRuntimeError("session_locked");
    if (choice === "prompt") {
      this.forcePrompt = true;
      this.silenced = false;
      return this.modes.readSetup();
    }
    if (choice === "install") {
      this.modes.write({ mode: "local", setup: "accepted" });
      this.forcePrompt = false;
      this.silenced = true;
      this.host.log("Lokale Installation bestätigt.");
      await this.startDownload();
      return "accepted";
    }
    this.modes.write({ mode: "byok", setup: choice === "later" ? "later" : "declined" });
    this.forcePrompt = false;
    this.silenced = true;
    void this.controller?.stop().then((status) => { this.runtime = { phase: status.phase, baseUrl: null }; }).catch(() => undefined);
    this.host.log(choice === "later" ? "Lokale Installation verschoben. Es wird nichts heruntergeladen." : "Lokale Installation abgelehnt. Es wird nichts heruntergeladen.");
    return choice === "later" ? "later" : "declined";
  }

  async setMode(next: InferenceMode): Promise<InferenceMode> {
    if (!isInferenceMode(next)) throw new InferenceRuntimeError("cross_mode_forbidden");
    if (this.gate.active) throw new InferenceRuntimeError("session_locked");
    const setup = next === "local" ? "accepted" : this.modes.readSetup() === "pending" ? "later" : this.modes.readSetup();
    this.modes.write({ mode: next, setup });
    this.forcePrompt = false;
    this.silenced = true;
    this.host.log(next === "local" ? "Betriebsmodus: lokale Inferenz. Kein Cloud-Anbieter wird verwendet." : "Betriebsmodus: eigener Schlüssel. Die lokale Engine wird nicht als Ersatz verwendet.");
    if (next === "byok") void this.controller?.stop().then((status) => { this.runtime = { phase: status.phase, baseUrl: null }; }).catch(() => undefined);
    if (next === "local") {
      await this.startDownload();
      await this.warmLocalRuntime();
    }
    return next;
  }

  /** Remembers how many layers move to the GPU. A running task keeps the engine it started with. */
  async setGpuPreference(preference: GpuPreference): Promise<void> {
    if (!isGpuPreference(preference)) throw new InferenceRuntimeError("runtime_unavailable");
    if (this.gate.active) throw new InferenceRuntimeError("session_locked");
    this.modes.write({ gpu: preference });
    if (!this.controller) return;
    if (this.runtime.phase === "ready" || this.runtime.phase === "starting") {
      try {
        const status = await this.controller.stop();
        this.runtime = { phase: status.phase, baseUrl: null };
      } catch {
        this.runtime = { phase: "stopped", baseUrl: null };
      }
    }
    await this.warmLocalRuntime();
  }

  /**
   * Stops the active local sidecar when switching llama ↔ colibri.
   * Persistence of `localEngine` lives in desktop-config.json (POST /config).
   */
  async applyLocalEngine(_engine: LocalEngineId): Promise<void> {
    if (this.gate.active) throw new InferenceRuntimeError("session_locked");
    if (!this.controller) {
      this.runtime = { phase: "stopped", baseUrl: null };
      return;
    }
    try {
      const status = await this.controller.stop();
      this.runtime = { phase: status.phase, baseUrl: null, detail: status.detail ?? null };
    } catch {
      this.runtime = { phase: "stopped", baseUrl: null };
    }
    this.host.log(_engine === "colibri"
      ? "Lokale Engine: Colibri (Pro / Low-VRAM). llama-server gestoppt."
      : "Lokale Engine: llama-server (Standard). Colibri gestoppt.");
  }

  managedModels(): { root: string; files: ManagedModelFile[] } {
    return listManagedModels(this.modelsDir);
  }

  deleteManagedModel(id: string): { ok: boolean; removedBytes: number; message: string } {
    if (this.gate.active || this.importing || this.task) throw new InferenceRuntimeError("session_locked");
    return removeManagedModel(this.modelsDir, id);
  }

  /** MoE catalog listing (live Python or static-fallback). */
  listColibriCatalog(): ColibriCatalogResponse {
    return loadColibriCatalog({ modelsDir: this.modelsDir });
  }

  /**
   * Download a Colibri catalog model via setup_download.py.
   * Refuses when free disk is insufficient. Progress updates snapshot.model.
   */
  async downloadColibriModel(id: string, options?: { waitForCompletion?: boolean }): Promise<ColibriDownloadResult> {
    if (!/^[A-Za-z0-9._-]{1,80}$/.test(id)) {
      return { ok: false, id, message: "Ungültige Modell-ID." };
    }
    const runtime = probeColibriStatus();
    if (!runtime.available) {
      return { ok: false, id, message: runtime.message ?? "Colibri ist optional und braucht Python 3.10 sowie colibri.exe." };
    }
    if (this.gate.active || this.importing) throw new InferenceRuntimeError("session_locked");
    if (this.task) {
      return { ok: false, id, message: "Ein anderer Download läuft bereits.", modelDir: colibriModelDir(this.modelsDir, id) };
    }
    const catalog = loadColibriCatalog({ modelsDir: this.modelsDir });
    const entry = catalog.models.find((model) => model.id === id);
    if (!entry) return { ok: false, id, message: `Unbekanntes Colibri-Modell: ${id}` };

    if (isColibriModelInstalled(this.modelsDir, id)) {
      const bytes = Math.max(1, Math.round(entry.downloadGb * 1_000_000_000));
      this.colibriSelection = { id: entry.id, label: entry.name, bytes };
      this.received = bytes;
      this.transferPhase = "idle";
      this.error = null;
      return {
        ok: true,
        id,
        message: "Colibri-Modell ist bereits installiert.",
        modelDir: colibriModelDir(this.modelsDir, id),
        bytesTotal: bytes,
        bytesDone: bytes,
      };
    }

    const diskGate = assertDiskForDownload(entry.downloadGb, freeDiskGb(this.modelsDir) ?? entry.diskFreeGb ?? null);
    if (!diskGate.ok) {
      this.transferPhase = "failed";
      this.error = diskGate.message;
      this.host.log(diskGate.message);
      return { ok: false, id, message: diskGate.message, diskRefused: true };
    }

    const bytes = Math.max(1, Math.round(entry.downloadGb * 1_000_000_000));
    this.colibriSelection = { id: entry.id, label: entry.name, bytes };
    this.received = 0;
    this.samples = [];
    this.error = null;
    this.cancelled = false;
    this.cleanupActivePartials("restart");
    this.transferPhase = "downloading";
    const epoch = this.transferEpoch;
    this.host.log(`Colibri-Download startet: ${entry.name} (~${entry.downloadGb.toFixed(1)} GB).`);

    const controller = new AbortController();
    this.abort = controller;
    let downloadOk = false;
    this.task = (async () => {
      try {
        const result = await downloadColibriCatalogModel({
          id,
          modelsDir: this.modelsDir,
          signal: controller.signal,
          onProgress: (progress) => {
            if (epoch !== this.transferEpoch) return;
            this.received = progress.received;
            this.transferPhase = progress.phase;
            this.samples.push({ at: Date.now(), bytes: progress.received });
            const cutoff = Date.now() - 10_000;
            if (this.samples.length > 40) this.samples = this.samples.filter((sample) => sample.at >= cutoff);
          },
        });
        if (epoch !== this.transferEpoch) return;
        if (!result.ok) {
          const wasCancelled = this.cancelled || Boolean(result.cancelled);
          this.cleanupActivePartials(wasCancelled ? "cancel" : "error");
          this.received = 0;
          this.samples = [];
          this.transferPhase = wasCancelled ? "cancelled" : "failed";
          this.error = wasCancelled ? null : (result.message ?? "Colibri-Download fehlgeschlagen.");
          if (this.error) this.host.log(this.error);
          else this.host.log(`Colibri-Download abgebrochen: ${entry.name}`);
          return;
        }
        this.received = result.bytesDone ?? bytes;
        this.transferPhase = "idle";
        this.error = null;
        downloadOk = true;
        this.host.log(`Colibri-Modell bereit: ${entry.name}`);
      } catch (error) {
        if (epoch !== this.transferEpoch) return;
        if (this.cancelled) {
          this.cleanupActivePartials("cancel");
          this.received = 0;
          this.samples = [];
          this.transferPhase = "cancelled";
          this.error = null;
          this.host.log(`Colibri-Download abgebrochen: ${entry.name}`);
          return;
        }
        this.cleanupActivePartials("error");
        this.received = 0;
        this.transferPhase = "failed";
        this.error = error instanceof Error ? error.message : "Colibri-Download fehlgeschlagen.";
        this.host.log(this.error);
      } finally {
        if (epoch === this.transferEpoch) this.abort = undefined;
      }
    })().finally(() => {
      if (epoch === this.transferEpoch) this.task = null;
    });

    if (!options?.waitForCompletion) {
      return {
        ok: true,
        id,
        message: "Colibri-Download gestartet.",
        modelDir: colibriModelDir(this.modelsDir, id),
        bytesTotal: bytes,
        bytesDone: 0,
      };
    }

    await this.task;
    return {
      ok: downloadOk,
      id,
      message: downloadOk ? "Colibri-Modell heruntergeladen." : this.error ?? "Download fehlgeschlagen.",
      modelDir: colibriModelDir(this.modelsDir, id),
      bytesTotal: bytes,
      bytesDone: this.received,
      diskRefused: Boolean(this.error && /Speicherplatz/i.test(this.error)),
    };
  }

  /**
   * Activate a Colibri catalog model. Caller must persist localEngine=colibri first
   * (or this method returns a clear engine-switch hint). Does not touch llama default.
   */
  async activateColibriModel(id: string, options?: { localEngine?: LocalEngineId; download?: boolean }): Promise<ColibriActivateResult> {
    if (!/^[A-Za-z0-9._-]{1,80}$/.test(id)) {
      return { ok: false, id, engineSwitched: false, localEngine: "colibri", message: "Ungültige Modell-ID." };
    }
    if (this.gate.active || this.importing) throw new InferenceRuntimeError("session_locked");
    const runtime = probeColibriStatus();
    if (!runtime.available) {
      return {
        ok: false,
        id,
        engineSwitched: false,
        localEngine: "colibri",
        message: runtime.message ?? "Colibri ist optional und braucht Python 3.10 sowie colibri.exe.",
      };
    }

    const catalog = loadColibriCatalog({ modelsDir: this.modelsDir });
    const entry = catalog.models.find((model) => model.id === id);
    if (!entry) {
      return { ok: false, id, engineSwitched: false, localEngine: "colibri", message: `Unbekanntes Colibri-Modell: ${id}` };
    }

    const previous = options?.localEngine ?? "llama";
    const engineSwitched = previous !== "colibri";
    const bytes = Math.max(1, Math.round(entry.downloadGb * 1_000_000_000));
    this.colibriSelection = { id: entry.id, label: entry.name, bytes };
    this.modes.write({ modelId: `colibri:${entry.id}` });

    const installed = isColibriModelInstalled(this.modelsDir, id);
    const modelDir = colibriModelDir(this.modelsDir, id);
    if (!installed && options?.download !== false) {
      const dl = await this.downloadColibriModel(id);
      if (!dl.ok) {
        return {
          ok: false,
          id,
          engineSwitched,
          localEngine: "colibri",
          needsDownload: true,
          modelDir,
          message: dl.message ?? "Download fehlgeschlagen.",
        };
      }
    } else if (!installed) {
      return {
        ok: false,
        id,
        engineSwitched,
        localEngine: "colibri",
        needsDownload: true,
        modelDir,
        message: `Modell „${entry.name}“ ist noch nicht heruntergeladen.`,
      };
    }

    this.host.log(engineSwitched
      ? `Colibri-Modell aktiviert (${entry.name}). Engine wurde auf colibri umgestellt.`
      : `Colibri-Modell aktiviert (${entry.name}).`);
    return {
      ok: true,
      id,
      engineSwitched,
      localEngine: "colibri",
      needsDownload: !installed,
      modelDir,
      message: engineSwitched
        ? `Engine auf Colibri umgestellt. Modell „${entry.name}“ ist aktiv.`
        : `Modell „${entry.name}“ ist aktiv (Colibri).`,
    };
  }

  /** Remembers which local model to install. A running task keeps the model it started with. */
  async setLocalModel(id: string): Promise<void> {
    if (!/^[A-Za-z0-9._-]{1,80}$/.test(id)) throw new InferenceRuntimeError("no_tool_model");
    if (this.gate.active || this.importing) throw new InferenceRuntimeError("session_locked");
    await this.ensureSelection();
    if (!this.hardware) throw new InferenceRuntimeError("insufficient_hardware");
    const resolved = resolveLocalSelection(this.hardware, this.knownModels(), id);
    if (!resolved.model || resolved.model.id !== id) {
      const reason = resolved.reason === "missing_avx2" ? "missing_avx2" : resolved.reason === "no_tool_model" ? "no_tool_model" : "insufficient_hardware";
      throw new InferenceRuntimeError(reason);
    }
    this.modes.write({ modelId: id });
    this.selection = resolved;
    this.received = 0;
    this.samples = [];
    if (this.task) {
      await this.cancelDownload();
    }
    this.error = null;
    this.transferPhase = "idle";
    if (this.controller && (this.runtime.phase === "ready" || this.runtime.phase === "starting")) {
      try {
        const status = await this.controller.stop();
        this.runtime = { phase: status.phase, baseUrl: null };
      } catch {
        this.runtime = { phase: "stopped", baseUrl: null };
      }
    }
    if (this.mode() === "local" && this.modes.readSetup() === "accepted" && !this.task) {
      const paths = installedPaths(this.modelsDir, resolved.model);
      if (!readVerified(paths.finalPath, paths.markerPath, resolved.model)) {
        if (resolved.model.absolutePath) throw new InferenceRuntimeError("model_not_ready");
        await this.startDownload();
      } else {
        await this.warmLocalRuntime();
      }
    }
  }

  /**
   * Starts a model transfer only after the local engine is confirmed.
   * A missing engine resolves this promise without opening a connection.
   */
  async startDownload(): Promise<void> {
    if (this.importing) return;
    if (this.task) return;
    if (this.starting) return this.starting;
    this.starting = this.beginDownload().finally(() => { this.starting = null; });
    return this.starting;
  }

  /**
   * Abort the active transfer, wait for a terminal `cancelled` status, and delete partial bytes.
   * Safe to call when nothing is running (no-op aside from orphan sweep of the active selection).
   */
  async cancelDownload(): Promise<void> {
    if (!this.task && this.transferPhase !== "downloading" && this.transferPhase !== "verifying") {
      return;
    }
    this.cancelled = true;
    this.transferEpoch += 1;
    const epoch = this.transferEpoch;
    this.abort?.abort();
    const running = this.task;
    if (running) {
      let timedOut = false;
      await Promise.race([
        running.catch(() => undefined),
        new Promise<void>((resolve) => {
          setTimeout(() => {
            timedOut = true;
            resolve();
          }, CANCEL_WAIT_MS);
        }),
      ]);
      if (timedOut) {
        this.host.log("Download-Abbruch per Timeout erzwungen; Partials bereinigt.");
      }
    }
    if (epoch !== this.transferEpoch) return;
    this.cleanupActivePartials("cancel");
    this.received = 0;
    this.samples = [];
    this.transferPhase = "cancelled";
    this.error = null;
    this.abort = undefined;
    this.task = null;
  }

  async prepareModel(): Promise<void> {
    if (this.mode() !== "local") return;
    await this.startDownload();
    await (this.task ?? Promise.resolve());
    await this.warmLocalRuntime();
  }

  async activateByok(input: { provider: ByokProviderId; apiKey?: string; baseURL: string; model: string }): Promise<void> {
    await this.host.activateByok(input);
  }

  /** Local endpoint only. A missing runtime is an error, never a cloud URL. */
  async localEndpoint(): Promise<{ baseUrl: string; modelId: string }> {
    if (this.mode() !== "local") throw new InferenceRuntimeError("cross_mode_forbidden");
    if (this.controller?.inspect) {
      try {
        const inspected = await this.controller.inspect();
        if (inspected.phase === "missing_binary") {
          this.runtime = { phase: "missing_binary", baseUrl: null, detail: inspected.detail ?? null };
          throw withInferenceDetail("missing_binary", inspected.detail);
        }
      } catch (error) {
        if (error instanceof InferenceRuntimeError) throw error;
        throw new InferenceRuntimeError("runtime_unavailable");
      }
    }
    const selection = await this.ensureSelection();
    if (!selection.model) throw new InferenceRuntimeError(selection.reason === "missing_avx2" ? "missing_avx2" : selection.reason === "no_tool_model" ? "no_tool_model" : "insufficient_hardware");
    assertToolCapable(selection.model);
    const paths = installedPaths(this.modelsDir, selection.model);
    if (!readVerified(paths.finalPath, paths.markerPath, selection.model)) throw new InferenceRuntimeError("model_not_ready");
    if (!this.controller) throw new InferenceRuntimeError("runtime_unavailable");
    let status: LocalRuntimeStatus;
    try {
      status = await this.controller.start(paths.finalPath, selection.model.contextTokens, this.plannedGpuLayers(selection.model.bytes), this.hardware?.vramBytes ?? undefined);
    } catch (error) {
      if (error instanceof InferenceRuntimeError) throw error;
      throw new InferenceRuntimeError("runtime_unavailable");
    }
    if (status.phase === "missing_binary") throw withInferenceDetail("missing_binary", status.detail);
    if (status.phase !== "ready" || !status.baseUrl || !isLoopbackBaseUrl(status.baseUrl)) {
      throw withInferenceDetail("runtime_unhealthy", status.detail);
    }
    this.runtime = { phase: "ready", baseUrl: status.baseUrl };
    return { baseUrl: status.baseUrl, modelId: selection.model.id };
  }

  /**
   * Starts llama-server when a verified GGUF is already on disk.
   * Used after mode/GPU/model changes so chat is not the first process to discover a broken engine.
   * Soft-fails for missing models; hard engine failures are logged for the UI snapshot.
   */
  private async warmLocalRuntime(): Promise<void> {
    if (this.mode() !== "local" || !this.controller) return;
    const selection = this.selection ?? (await this.ensureSelection());
    if (!selection.model) return;
    const paths = installedPaths(this.modelsDir, selection.model);
    if (!readVerified(paths.finalPath, paths.markerPath, selection.model)) return;
    try {
      const status = await this.controller.start(paths.finalPath, selection.model.contextTokens, this.plannedGpuLayers(selection.model.bytes), this.hardware?.vramBytes ?? undefined);
      if (status.phase === "ready" && status.baseUrl && isLoopbackBaseUrl(status.baseUrl)) {
        this.runtime = { phase: "ready", baseUrl: status.baseUrl };
        return;
      }
      this.runtime = { phase: status.phase, baseUrl: null };
      if (status.phase === "missing_binary" || status.phase === "unhealthy") {
        const error = withInferenceDetail(status.phase === "missing_binary" ? "missing_binary" : "runtime_unhealthy", status.detail);
        this.error = error.message;
        this.host.log(error.message);
      }
    } catch (error) {
      if (error instanceof InferenceRuntimeError) {
        this.error = error.message;
        this.host.log(error.message);
      }
    }
  }

  noteLocalUsage(input: { promptTokens: number; completionTokens: number; durationMs: number }): void {
    const promptTokens = Number.isFinite(input.promptTokens) && input.promptTokens > 0 ? Math.floor(input.promptTokens) : 0;
    const completionTokens = Number.isFinite(input.completionTokens) && input.completionTokens > 0 ? Math.floor(input.completionTokens) : 0;
    const contextTokens = this.selection?.model?.contextTokens ?? this.sessionStats.contextTokens;
    this.sessionStats = {
      promptTokens: this.sessionStats.promptTokens + promptTokens,
      completionTokens: this.sessionStats.completionTokens + completionTokens,
      totalTokens: this.sessionStats.totalTokens + promptTokens + completionTokens,
      tokensPerSecond: tokensPerSecond(completionTokens, input.durationMs),
      contextTokens,
      contextPercent: contextFillPercent(promptTokens, contextTokens),
    };
  }

  async monitor(): Promise<LocalMonitor> {
    await this.ensureSelection();
    const process = await this.processMetrics();
    return {
      mode: this.mode(),
      hardware: this.hardware,
      gpu: this.gpuView(),
      model: this.selection?.model ? { id: this.selection.model.id, label: this.selection.model.label, contextTokens: this.selection.model.contextTokens } : null,
      process: {
        ...process,
        ramPercent: memoryPercent(process.rssBytes, this.hardware?.ramBytes ?? null),
        vramPercent: memoryPercent(process.vramBytes, this.hardware?.vramBytes ?? null),
      },
      session: this.sessionStats,
    };
  }

  async snapshot(): Promise<InferenceSnapshot> {
    await this.ensureSelection();
    this.noteOllama();
    const runtime = await this.runtimeView();
    const runtimeHealth = await buildRuntimeHealth({
      binaryOk: runtime.phase !== "missing_binary",
      binaryDetail: runtime.phase === "missing_binary" ? runtime.detail ?? null : null,
      modelsDir: this.modelsDir,
    });
    let byok: InferenceSnapshot["byok"] = { provider: null, hasKey: false, baseURL: "", model: "" };
    let localEngine: LocalEngineId = "llama";
    try {
      const config = await this.host.publicConfig();
      byok = { provider: this.host.byokProvider(), hasKey: config.hasApiKey, baseURL: config.baseURL, model: config.model };
      localEngine = config.localEngine === "colibri" ? "colibri" : "llama";
    } catch { /* config stays empty; the key is never part of this view */ }
    const colibriModelPath = this.colibriSelection
      ? colibriModelDir(this.modelsDir, this.colibriSelection.id)
      : null;
    const colibri = probeColibriStatus({
      env: process.env,
      platform: process.platform,
      modelDir: localEngine === "colibri" && colibriModelPath && fs.existsSync(colibriModelPath)
        ? colibriModelPath
        : null,
    });
    return {
      mode: this.mode(),
      switchable: !this.gate.active,
      activeSessions: this.gate.activeCount,
      ollamaDetected: this.ollamaDetected,
      selectionReason: this.selection?.reason ?? null,
      hardware: this.hardware,
      gpu: this.gpuView(),
      models: this.hardware ? localModelOptions(this.hardware, this.knownModels()) : [],
      setup: { choice: this.modes.readSetup(), prompt: this.promptVisible() },
      model: this.modelView(),
      runtime,
      engine: {
        missing: runtime.phase === "missing_binary",
        message: runtime.phase === "missing_binary"
          ? withInferenceDetail("missing_binary", runtime.detail).message
          : runtime.phase === "unhealthy"
            ? withInferenceDetail("runtime_unhealthy", runtime.detail).message
            : null,
      },
localEngine,
      colibri,
      runtimeHealth,
      activity: this.chatActivity,
      byok,
    };
  }

  private plannedGpuLayers(modelBytes: number): number {
    const hardware = this.hardware;
    return recommendGpuLayers({
      backend: hardware ? gpuBackendOf(hardware) : "none",
      vramBytes: hardware?.vramBytes ?? null,
      ramBytes: hardware?.ramBytes ?? null,
      modelBytes,
      preference: this.modes.readGpu(),
    });
  }

  private gpuView(): GpuStatus {
    const modelBytes = this.selection?.model?.bytes ?? 0;
    const hardware = this.hardware;
    const backend = hardware ? gpuBackendOf(hardware) : "none";
    const preference = this.modes.readGpu();
    return {
      backend,
      preference,
      layers: this.plannedGpuLayers(modelBytes),
      capacity: nominalGpuLayers(modelBytes),
    };
  }

  private noteOllama(): void {
    if (this.ollamaTask) return;
    this.ollamaTask = this.detect().then((found) => { this.ollamaDetected = found; }).catch(() => { this.ollamaDetected = false; });
  }

  private async ensureSelection(): Promise<ModelSelection> {
    if (!this.hardwareTask) {
      this.hardwareTask = probeHardware(this.modelsDir, this.probe).then((profile) => { this.hardware = profile; }).catch(() => { this.hardware = null; });
    }
    await this.hardwareTask;
    if (this.pending) {
      this.selection = { model: this.pending, reason: "selected" };
      return this.selection;
    }
    if (this.hardware) {
      const chosen = this.modes.readModel();
      if (chosen?.startsWith("colibri:")) {
        const colibriId = chosen.slice("colibri:".length);
        if (!this.colibriSelection || this.colibriSelection.id !== colibriId) {
          const catalog = loadColibriCatalog({ modelsDir: this.modelsDir, forceStatic: true });
          const entry = catalog.models.find((model) => model.id === colibriId);
          if (entry) {
            this.colibriSelection = {
              id: entry.id,
              label: entry.name,
              bytes: Math.max(1, Math.round(entry.downloadGb * 1_000_000_000)),
            };
          }
        }
        this.selection = { model: null, reason: "selected" };
        return this.selection;
      }
      if (!this.selection || (chosen !== null && this.selection.model?.id !== chosen)) {
        this.selection = resolveLocalSelection(this.hardware, this.knownModels(), chosen);
      }
    }
    return this.selection ?? { model: null, reason: "insufficient_ram" };
  }

  private modelView(): InferenceSnapshot["model"] {
    if (this.colibriSelection) {
      const sel = this.colibriSelection;
      let phase: NonNullable<InferenceSnapshot["model"]>["phase"] = "missing";
      let received = this.received;
      if (
        this.transferPhase === "downloading" ||
        this.transferPhase === "verifying" ||
        this.transferPhase === "failed" ||
        this.transferPhase === "paused" ||
        this.transferPhase === "cancelled"
      ) {
        phase = this.transferPhase;
      } else if (isColibriModelInstalled(this.modelsDir, sel.id)) {
        phase = "ready";
        received = sel.bytes;
      }
      const error = phase === "failed" ? this.error : null;
      return {
        id: sel.id,
        label: sel.label,
        bytes: sel.bytes,
        received: phase === "cancelled" ? 0 : received,
        supportsTools: true,
        phase,
        error,
        speed: downloadSpeed(this.samples),
      };
    }
    const model = this.selection?.model;
    if (!model) return null;
    const paths = installedPaths(this.modelsDir, model);
    let phase: NonNullable<InferenceSnapshot["model"]>["phase"] = "missing";
    let received = this.received;
    if (
      this.transferPhase === "downloading" ||
      this.transferPhase === "verifying" ||
      this.transferPhase === "failed" ||
      this.transferPhase === "paused" ||
      this.transferPhase === "cancelled"
    ) {
      phase = this.transferPhase;
    } else if (readVerified(paths.finalPath, paths.markerPath, model)) {
      phase = "ready";
      received = model.bytes;
    } else if (fs.existsSync(paths.partialPath)) {
      // Incomplete leftovers should not look "paused/resumable" after cleanup policy —
      // still report paused only if a partial somehow remains.
      phase = "paused";
      received = fs.statSync(paths.partialPath).size;
    }
    const error = phase === "failed" ? this.error ?? failureMessage(this.selection?.reason ?? "insufficient_ram") : null;
    return {
      id: model.id,
      label: model.label,
      bytes: model.bytes,
      received: phase === "cancelled" ? 0 : received,
      supportsTools: model.supportsTools,
      phase,
      error: phase === "failed" ? error : null,
      speed: downloadSpeed(this.samples),
    };
  }

  private async runtimeView(): Promise<InferenceSnapshot["runtime"]> {
    if (!this.controller) return this.mode() === "local" ? { phase: "unavailable", baseUrl: null } : { phase: "stopped", baseUrl: null };
    try {
      if (this.mode() === "local" && this.controller.inspect && this.runtime.phase !== "ready") {
        const inspected = await this.controller.inspect();
        if (inspected.phase === "missing_binary") {
          this.runtime = { phase: "missing_binary", baseUrl: null, detail: inspected.detail ?? null };
          return this.runtime;
        }
        if (!this.task && this.transferPhase === "failed" && this.error?.startsWith(new InferenceRuntimeError("missing_binary").message)) {
          this.error = null;
          this.transferPhase = "idle";
        }
      }
      const status = await this.controller.status();
      const baseUrl = status.baseUrl && isLoopbackBaseUrl(status.baseUrl) ? status.baseUrl : null;
      this.runtime = { phase: status.phase, baseUrl, detail: status.detail ?? null };
      return this.runtime;
    } catch {
      return { phase: "unavailable", baseUrl: null };
    }
  }

  /** `true` means the transfer must not start and nothing may be fetched. */
  private async rejectMissingEngine(): Promise<boolean> {
    if (this.mode() !== "local" || !this.controller?.inspect) return false;
    try {
      const status = await this.controller.inspect();
      if (status.phase !== "missing_binary") return false;
      this.runtime = { phase: "missing_binary", baseUrl: null, detail: status.detail ?? null };
      this.transferPhase = "failed";
      this.error = withInferenceDetail("missing_binary", status.detail).message;
      this.host.log(this.error);
      return true;
    } catch {
      this.runtime = { phase: "unavailable", baseUrl: null };
      this.transferPhase = "failed";
      this.error = new InferenceRuntimeError("runtime_unavailable").message;
      this.host.log(this.error);
      return true;
    }
  }

  private async beginDownload(): Promise<void> {
    if (await this.rejectMissingEngine()) return;
    if (this.task) return;
    this.cancelled = false;
    this.error = null;
    this.samples = [];
    this.received = 0;
    // Fresh start: drop any leftover partial for this model before fetching.
    this.cleanupActivePartials("restart");
    this.transferPhase = "downloading";
    const epoch = this.transferEpoch;
    this.host.log("Der Download startet auf diesem Gerät. Es wurde kein Cloud-Anbieter kontaktiert.");
    this.task = this.continueDownload(epoch).finally(() => {
      if (epoch === this.transferEpoch) this.task = null;
    });
  }

  private async continueDownload(epoch: number): Promise<void> {
    const controller = new AbortController();
    this.abort = controller;
    try {
      const selection = await this.ensureSelection();
      if (epoch !== this.transferEpoch) return;
      this.selection = selection;
      if (!selection.model) {
        this.transferPhase = "failed";
        this.error = failureMessage(selection.reason);
        return;
      }
      assertToolCapable(selection.model);
      await downloadModel(this.modelsDir, selection.model, {
        fetch: this.fetchImpl,
        signal: controller.signal,
        onProgress: (progress) => {
          if (epoch !== this.transferEpoch) return;
          this.received = progress.received;
          this.transferPhase = progress.phase;
          this.samples.push({ at: Date.now(), bytes: progress.received });
          const cutoff = Date.now() - 10_000;
          if (this.samples.length > 40) this.samples = this.samples.filter((sample) => sample.at >= cutoff);
        },
      });
      if (epoch !== this.transferEpoch) return;
      this.received = selection.model.bytes;
      this.error = null;
      this.transferPhase = "idle";
      this.host.log("Lokales Modell geprüft und bereit. Es wurde kein Cloud-Anbieter kontaktiert.");
      await this.warmLocalRuntime();
    } catch (error) {
      if (epoch !== this.transferEpoch) return;
      if (this.cancelled) {
        this.cleanupActivePartials("cancel");
        this.received = 0;
        this.samples = [];
        this.transferPhase = "cancelled";
        this.error = null;
        this.host.log("Download abgebrochen; unvollständige Daten entfernt.");
        return;
      }
      this.cleanupActivePartials("error");
      this.received = 0;
      this.transferPhase = "failed";
      this.error = error instanceof InferenceRuntimeError ? error.message : new InferenceRuntimeError("download_failed").message;
      this.host.log(this.error);
    } finally {
      if (epoch === this.transferEpoch) this.abort = undefined;
    }
  }

  private async processMetrics(): Promise<RuntimeMetrics> {
    const empty: RuntimeMetrics = { cpuPercent: null, rssBytes: null, vramBytes: null };
    const now = Date.now();
    if (this.metricsCache && now - this.metricsCache.at < 2_000) return this.metricsCache.value;
    if (!this.controller?.metrics) {
      this.metricsCache = { at: now, value: empty };
      return empty;
    }
    try {
      const value = await this.controller.metrics();
      this.metricsCache = { at: now, value };
      return value;
    } catch {
      this.metricsCache = { at: now, value: empty };
      return empty;
    }
  }
}
