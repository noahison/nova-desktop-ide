import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { apiGet, apiPost } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { GpuAcceleration, acceleratorSummary, parseGpuView, type GpuPreference, type GpuView } from "@/components/nova/GpuAcceleration";
import { LocalModelChoices, parseModels, type ModelOption } from "@/components/nova/LocalModelChoices";

type RuntimeMode = "local" | "byok";
type ModelPhase = "missing" | "downloading" | "verifying" | "ready" | "failed" | "paused";

interface RuntimeModel {
  id: string;
  label: string;
  bytes: number;
  received: number;
  supportsTools: boolean;
  phase: ModelPhase;
  error: string | null;
}

interface RuntimeSnapshot {
  mode: RuntimeMode;
  switchable: boolean;
  ollamaDetected: boolean;
  selectionReason: string | null;
  setup: { choice: string; prompt: boolean };
  hardware: { ramBytes: number; vramBytes: number | null; cpuCores: number; avx2: boolean; cpuModel: string; gpuName: string | null; freeDiskBytes: number; cuda: boolean; metal: boolean; gpuBackend: "cuda" | "metal" | "none" } | null;
  gpu: GpuView | null;
  models: ModelOption[];
  model: (RuntimeModel & { speed: { megabytesPerSecond: number; megabitsPerSecond: number } }) | null;
  runtime: { phase: string };
  engine: { missing: boolean; message: string | null };
}

const MODEL_PHASES = new Set<ModelPhase>(["missing", "downloading", "verifying", "ready", "failed", "paused"]);

function isMode(value: unknown): value is RuntimeMode {
  return value === "local" || value === "byok";
}

function numberOr(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function parseHardware(value: unknown): RuntimeSnapshot["hardware"] {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (typeof item.ramBytes !== "number" || typeof item.cpuCores !== "number" || typeof item.avx2 !== "boolean") return null;
  return {
    ramBytes: item.ramBytes,
    vramBytes: typeof item.vramBytes === "number" ? item.vramBytes : null,
    cpuCores: item.cpuCores,
    avx2: item.avx2,
    cpuModel: typeof item.cpuModel === "string" ? item.cpuModel : "",
    gpuName: typeof item.gpuName === "string" ? item.gpuName : null,
    freeDiskBytes: numberOr(item.freeDiskBytes),
    cuda: item.cuda === true,
    metal: item.metal === true,
    gpuBackend: item.gpuBackend === "cuda" || item.gpuBackend === "metal" || item.gpuBackend === "none" ? item.gpuBackend : item.cuda === true ? "cuda" : item.metal === true ? "metal" : "none",
  };
}

export function parseRuntime(value: unknown): RuntimeSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (!isMode(body.mode) || typeof body.switchable !== "boolean" || typeof body.ollamaDetected !== "boolean") return null;
  const runtime = body.runtime;
  if (!runtime || typeof runtime !== "object" || typeof (runtime as { phase?: unknown }).phase !== "string") return null;
  let model: RuntimeModel | null = null;
  if (body.model !== null && body.model !== undefined) {
    if (!body.model || typeof body.model !== "object") return null;
    const item = body.model as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.label !== "string" || typeof item.bytes !== "number" || typeof item.received !== "number" || typeof item.supportsTools !== "boolean" || typeof item.phase !== "string" || !MODEL_PHASES.has(item.phase as ModelPhase)) return null;
    model = {
      id: item.id,
      label: item.label,
      bytes: item.bytes,
      received: item.received,
      supportsTools: item.supportsTools,
      phase: item.phase as ModelPhase,
      error: typeof item.error === "string" ? item.error : null,
    };
  }
  const speed = model && itemSpeed(body.model);
  const setupRecord = body.setup && typeof body.setup === "object" ? body.setup as Record<string, unknown> : null;
  return {
    mode: body.mode,
    switchable: body.switchable,
    ollamaDetected: body.ollamaDetected,
    selectionReason: typeof body.selectionReason === "string" ? body.selectionReason : null,
    setup: { choice: typeof setupRecord?.choice === "string" ? setupRecord.choice : "pending", prompt: setupRecord?.prompt === true },
    hardware: parseHardware(body.hardware),
    gpu: parseGpuView(body.gpu),
    models: parseModels(body.models),
    model: model ? { ...model, speed: speed ?? { megabytesPerSecond: 0, megabitsPerSecond: 0 } } : null,
    runtime: { phase: (runtime as { phase: string }).phase },
    engine: parseEngine(body.engine),
  };
}

function parseEngine(value: unknown): RuntimeSnapshot["engine"] {
  if (!value || typeof value !== "object") return { missing: false, message: null };
  const record = value as Record<string, unknown>;
  return { missing: record.missing === true, message: typeof record.message === "string" ? record.message : null };
}

function itemSpeed(model: unknown): { megabytesPerSecond: number; megabitsPerSecond: number } | null {
  if (!model || typeof model !== "object" || !("speed" in model)) return null;
  const speed = (model as { speed?: unknown }).speed;
  if (!speed || typeof speed !== "object") return null;
  const record = speed as Record<string, unknown>;
  return { megabytesPerSecond: numberOr(record.megabytesPerSecond), megabitsPerSecond: numberOr(record.megabitsPerSecond) };
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

interface RuntimeContextValue {
  snapshot: RuntimeSnapshot | null;
  notice: string;
  busy: boolean;
  choose(mode: RuntimeMode): void;
  setup(action: "start" | "cancel"): void;
  decide(choice: "install" | "later" | "decline"): void;
  configureGpu(preference: GpuPreference): Promise<void>;
  configureModel(id: string): Promise<void>;
}

const RuntimeContext = createContext<RuntimeContextValue | null>(null);

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [snapshot, setSnapshot] = useState<RuntimeSnapshot | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () => {
      apiGet<unknown>("/inference").then((body) => {
        if (!alive) return;
        const next = parseRuntime(body);
        if (next) { setSnapshot(next); setNotice(""); }
      }).catch((error: unknown) => {
        if (alive) setNotice(errorText(error) || t("runtime.loadFailed"));
      });
    };
    load();
    const timer = window.setInterval(load, 1000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [t]);
  async function choose(mode: RuntimeMode) {
    if (!snapshot || busy || snapshot.mode === mode) return;
    if (mode === "local" && snapshot.setup.choice !== "accepted" && snapshot.model?.phase !== "ready") {
      setBusy(true);
      try {
        const next = parseRuntime(await apiPost<unknown>("/inference/setup-choice", { choice: "prompt" }));
        if (next) setSnapshot(next);
      } catch (error) {
        setNotice(errorText(error) || t("runtime.switchFailed"));
      } finally {
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    try {
      const next = parseRuntime(await apiPost<unknown>("/inference/mode", { mode }));
      if (!next) throw new Error(t("runtime.switchFailed"));
      setSnapshot(next);
      setNotice("");
    } catch (error) {
      setNotice(errorText(error) || t("runtime.switchFailed"));
    } finally {
      setBusy(false);
    }
  }
  async function decide(choice: "install" | "later" | "decline") {
    setBusy(true);
    try {
      const next = parseRuntime(await apiPost<unknown>("/inference/setup-choice", { choice }));
      if (next) { setSnapshot(next); setNotice(""); }
    } catch (error) {
      setNotice(errorText(error) || t("runtime.switchFailed"));
    } finally {
      setBusy(false);
    }
  }
  async function configureModel(id: string) {
    try {
      const next = parseRuntime(await apiPost<unknown>("/inference/model", { id }));
      if (!next) throw new Error(t("runtime.switchFailed"));
      setSnapshot(next);
      setNotice("");
    } catch (error) {
      setNotice(errorText(error) || t("runtime.switchFailed"));
    }
  }
  async function configureGpu(preference: GpuPreference) {
    try {
      const next = parseRuntime(await apiPost<unknown>("/inference/gpu", { preference }));
      if (!next) throw new Error(t("runtime.switchFailed"));
      setSnapshot(next);
      setNotice("");
    } catch (error) {
      setNotice(errorText(error) || t("runtime.switchFailed"));
    }
  }
  async function setup(action: "start" | "cancel") {
    setBusy(true);
    try {
      const next = parseRuntime(await apiPost<unknown>("/inference/setup", { action }));
      if (next) setSnapshot(next);
    } catch (error) {
      setNotice(errorText(error) || t("runtime.switchFailed"));
    } finally {
      setBusy(false);
    }
  }
  return <RuntimeContext.Provider value={{ snapshot, notice, busy, choose, setup, decide, configureGpu, configureModel }}>{children}</RuntimeContext.Provider>;
}

export function useRuntime(): RuntimeContextValue {
  const value = useContext(RuntimeContext);
  if (!value) throw new Error("RuntimeProvider missing");
  return value;
}

export function useOptionalRuntime(): RuntimeContextValue | null {
  return useContext(RuntimeContext);
}

export function RuntimeSwitch() {
  const { t } = useTranslation();
  const { snapshot, notice, busy, choose } = useRuntime();
  const mode = snapshot?.mode;
  return (
    <div className="flex items-center gap-2">
      <div className="flex h-6 overflow-hidden rounded-sm border border-line" role="tablist" aria-label={t("runtime.label")} data-testid="runtime-toggle">
        {(["local", "byok"] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            data-testid={`runtime-toggle-${value}`}
            disabled={!snapshot || busy || (snapshot.switchable === false && mode !== value)}
            title={snapshot && !snapshot.switchable ? t("runtime.locked") : value === "local" ? t("runtime.localHint") : t("runtime.byokHint")}
            onClick={() => choose(value)}
            className={`px-2 font-mono text-[10px] tracking-wide ${mode === value ? "bg-amber text-page" : "text-ink-3 hover:bg-raised hover:text-ink"}`}
          >
            {t(value === "local" ? "runtime.local" : "runtime.byok")}
          </button>
        ))}
      </div>
      {notice && <p role="status" className="sr-only">{notice}</p>}
    </div>
  );
}

export function RuntimeSetup() {
  const { t } = useTranslation();
  const { snapshot, setup } = useRuntime();
  if (!snapshot || snapshot.setup.prompt) return null;
  const model = snapshot.mode === "local" ? snapshot.model : null;
  const engineMissing = snapshot.mode === "local" && (snapshot.runtime.phase === "missing_binary" || snapshot.engine.missing);
  const blocked = snapshot.mode === "local" && !model && (snapshot.selectionReason === "missing_avx2" || snapshot.selectionReason === "insufficient_ram" || snapshot.selectionReason === "insufficient_disk" || snapshot.selectionReason === "no_tool_model");
  const live = model !== null && !engineMissing && (model.phase === "downloading" || model.phase === "verifying" || model.phase === "paused");
  if ((!model && !blocked && !engineMissing) || (model?.phase === "ready" && !engineMissing)) return null;
  const percent = model && model.bytes > 0 ? Math.max(0, Math.min(100, Math.round((model.received / model.bytes) * 100))) : 0;
  const hardwareIssue = snapshot.selectionReason === "missing_avx2"
    ? t("runtime.missingAvx2")
    : snapshot.selectionReason === "insufficient_ram" || snapshot.selectionReason === "insufficient_disk" || snapshot.selectionReason === "no_tool_model"
      ? t("runtime.insufficient")
      : "";
  const detail = engineMissing
    ? t("runtime.missingBinary")
    : model?.error || hardwareIssue || (model?.phase === "verifying" ? t("runtime.verifying") : model?.phase === "paused" ? t("runtime.paused") : model?.phase === "failed" ? t("runtime.failed") : t("runtime.setupBody"));
  return (
    <div className="border-b border-line bg-panel px-3 py-2" data-testid="runtime-setup">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[13px] text-ink">{t("runtime.setupTitle")}</p>
          <p className="text-[12px] leading-5 text-ink-3">{detail}</p>
        </div>
        {engineMissing ? null : model?.phase === "downloading" ? (
          <button type="button" className="font-mono text-[11px] text-ink-2 hover:text-ink" onClick={() => setup("cancel")}>{t("runtime.cancel")}</button>
        ) : model ? (
          <button type="button" className="font-mono text-[11px] text-ink-2 hover:text-ink" onClick={() => setup("start")}>{t("runtime.start")}</button>
        ) : null}
      </div>
      {model && !engineMissing ? (
        <div className="mt-2 h-1.5 overflow-hidden bg-raised" data-testid="runtime-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={t("runtime.progress", { received: formatBytes(model.received), total: formatBytes(model.bytes) })}>
          <div className="h-full bg-sky" style={{ width: `${percent}%` }} />
        </div>
      ) : null}
      {live && model ? (
        <div className="mt-2 space-y-1 font-mono text-[11px] text-ink-3" data-testid="download-live">
          <p data-testid="download-hardware">{hardwareLine(snapshot.hardware, t)}</p>
          <p data-testid="download-model">{model.label}</p>
          <p data-testid="download-speed">{t("runtime.speed", { mbps: model.speed.megabitsPerSecond.toFixed(1), mbs: model.speed.megabytesPerSecond.toFixed(1) })}</p>
          <p data-testid="download-integrity">{model.phase === "verifying" ? t("runtime.verifying") : t("runtime.sha256")}</p>
          <p>{t("runtime.progress", { received: formatBytes(model.received), total: formatBytes(model.bytes) })}{model.supportsTools ? ` · ${t("runtime.tools")}` : ""}{snapshot.ollamaDetected ? ` · ${t("runtime.ollama")}` : ""}</p>
        </div>
      ) : (
        <p className="mt-1 font-mono text-[11px] text-ink-3">
          {model && !engineMissing ? t("runtime.progress", { received: formatBytes(model.received), total: formatBytes(model.bytes) }) : hardwareIssue}
          {model && !engineMissing ? ` · ${model.label}` : ""}
          {snapshot.hardware && !live ? ` · ${hardwareLine(snapshot.hardware, t)}` : ""}
          {snapshot.runtime.phase === "unhealthy" ? ` · ${t("runtime.unhealthy")}` : ""}
        </p>
      )}
    </div>
  );
}

function hardwareLine(hardware: RuntimeSnapshot["hardware"], t: (key: string) => string): string {
  if (!hardware) return "";
  const avx = hardware.avx2 ? t("runtime.flagOn") : t("runtime.flagOff");
  const vram = hardware.vramBytes ? gib(hardware.vramBytes) : t("runtime.welcomeNone");
  const gpu = hardware.gpuName || t("runtime.welcomeNone");
  const cpu = hardware.cpuModel || t("runtime.welcomeNone");
  const accel = hardware.gpuBackend === "cuda" ? t("runtime.accelCuda") : hardware.gpuBackend === "metal" ? t("runtime.accelMetal") : t("runtime.accelCpu");
  return `${t("runtime.welcomeCpu")}: ${cpu} · ${hardware.cpuCores} ${t("runtime.welcomeCores")} · AVX2 ${avx} · ${t("runtime.welcomeRam")}: ${gib(hardware.ramBytes)} · ${t("runtime.welcomeGpu")}: ${gpu} · ${t("runtime.welcomeVram")}: ${vram} · ${t("runtime.accel")}: ${accel}`;
}

function gib(bytes: number): string {
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function LocalWelcome() {
  const { t } = useTranslation();
  const { snapshot, busy, decide, configureGpu, configureModel } = useRuntime();
  if (!snapshot?.setup.prompt) return null;
  const hardware = snapshot.hardware;
  const model = snapshot.model;
  const backend = snapshot.gpu?.backend ?? hardware?.gpuBackend ?? "none";
  const backendLabel = backend === "cuda" ? t("runtime.accelCuda") : backend === "metal" ? t("runtime.accelMetal") : t("runtime.accelCpu");
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 sm:p-8" role="presentation">
      <div role="dialog" aria-modal="true" aria-labelledby="local-setup-title" className="max-h-[calc(100vh-2rem)] w-[min(1600px,calc(100vw-2rem))] overflow-y-auto border border-line bg-panel p-6 sm:p-8" data-testid="local-setup-dialog">
        <h2 id="local-setup-title" className="text-[15px] font-medium text-ink">{t("runtime.welcomeTitle")}</h2>
        <p className="mt-2 max-w-3xl text-[13px] leading-5 text-ink-body">{t("runtime.welcomeBody")}</p>
        <dl className="mt-4 grid gap-2 sm:grid-cols-3 font-mono text-[12px] text-ink-body">
          <div className="border border-line bg-page px-3 py-2" data-testid="local-setup-cpu">{t("runtime.welcomeCpu")}: {hardware?.cpuModel || t("runtime.welcomeNone")} · {hardware?.cpuCores ?? "—"} {t("runtime.welcomeCores")} · AVX2 {hardware ? (hardware.avx2 ? t("runtime.flagOn") : t("runtime.flagOff")) : "—"}</div>
          <div className="border border-line bg-page px-3 py-2" data-testid="local-setup-ram">{t("runtime.welcomeRam")}: {hardware ? gib(hardware.ramBytes) : "—"}</div>
          <div className="border border-line bg-page px-3 py-2" data-testid="local-setup-gpu">{t("runtime.welcomeGpu")}: {hardware?.gpuName || t("runtime.welcomeNone")} · {t("runtime.welcomeVram")}: {hardware?.vramBytes ? gib(hardware.vramBytes) : "—"} · {backendLabel}</div>
        </dl>
        <h3 className="mt-5 text-[13px] font-medium text-ink">{t("runtime.modelChoose")}</h3>
        <LocalModelChoices models={snapshot.models} selectedId={model?.id ?? null} onSelect={configureModel} />
        <p className="mt-3 text-[13px] text-ink" data-testid="local-setup-model">{model ? t("runtime.welcomeModel", { model: model.label }) : t("runtime.insufficient")}</p>
        <h3 className="mt-5 text-[13px] font-medium text-ink">{t("runtime.accel")}</h3>
        <p className="mt-1 font-mono text-[12px] text-ink-body" data-testid="local-setup-accel">{snapshot.gpu ? acceleratorSummary(snapshot.gpu, t) : `${t("runtime.accel")}: ${backendLabel}`}</p>
        {snapshot.gpu ? <GpuAcceleration gpu={snapshot.gpu} onChange={configureGpu} /> : null}
        <div className="mt-6 flex flex-wrap gap-2">
          <button type="button" className="h-8 rounded-md bg-ink px-3 text-[13px] text-page disabled:opacity-40" data-testid="local-setup-yes" disabled={busy || !model} onClick={() => decide("install")}>{t("runtime.welcomeYes")}</button>
          <button type="button" className="h-8 rounded-md border border-line px-3 text-[13px] text-ink-body" data-testid="local-setup-later" disabled={busy} onClick={() => decide("later")}>{t("runtime.welcomeLater")}</button>
          <button type="button" className="h-8 rounded-md border border-line px-3 text-[13px] text-ink-body" data-testid="local-setup-no" disabled={busy} onClick={() => decide("decline")}>{t("runtime.welcomeNo")}</button>
        </div>
      </div>
    </div>
  );
}
