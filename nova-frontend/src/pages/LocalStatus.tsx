import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { apiGet } from "@/lib/api";
import { acceleratorName, parseGpuView, type GpuView } from "@/components/nova/GpuAcceleration";

interface Monitor {
  process: { cpuPercent: number | null; rssBytes: number | null; vramBytes: number | null; ramPercent: number | null; vramPercent: number | null };
  session: { totalTokens: number; tokensPerSecond: number; contextPercent: number; contextTokens: number };
  model: { label: string; contextTokens: number } | null;
  hardware: { ramBytes: number; vramBytes: number | null; gpuName: string | null; gpuBackend: "cuda" | "metal" | "none" } | null;
  gpu: GpuView | null;
}

function parseMonitor(value: unknown): Monitor | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  const process = body.process;
  const session = body.session;
  if (!process || typeof process !== "object" || !session || typeof session !== "object") return null;
  const proc = process as Record<string, unknown>;
  const stats = session as Record<string, unknown>;
  const num = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;
  const model = body.model && typeof body.model === "object" ? body.model as Record<string, unknown> : null;
  const hardware = body.hardware && typeof body.hardware === "object" ? body.hardware as Record<string, unknown> : null;
  if (typeof stats.totalTokens !== "number" || typeof stats.tokensPerSecond !== "number" || typeof stats.contextPercent !== "number") return null;
  return {
    process: {
      cpuPercent: num(proc.cpuPercent),
      rssBytes: num(proc.rssBytes),
      vramBytes: num(proc.vramBytes),
      ramPercent: num(proc.ramPercent),
      vramPercent: num(proc.vramPercent),
    },
    session: { totalTokens: stats.totalTokens, tokensPerSecond: stats.tokensPerSecond, contextPercent: stats.contextPercent, contextTokens: typeof stats.contextTokens === "number" ? stats.contextTokens : 0 },
    model: model && typeof model.label === "string" ? { label: model.label, contextTokens: typeof model.contextTokens === "number" ? model.contextTokens : 0 } : null,
    hardware: hardware && typeof hardware.ramBytes === "number" ? {
      ramBytes: hardware.ramBytes,
      vramBytes: typeof hardware.vramBytes === "number" ? hardware.vramBytes : null,
      gpuName: typeof hardware.gpuName === "string" ? hardware.gpuName : null,
      gpuBackend: hardware.gpuBackend === "cuda" || hardware.gpuBackend === "metal" || hardware.gpuBackend === "none" ? hardware.gpuBackend : hardware.cuda === true ? "cuda" : hardware.metal === true ? "metal" : "none",
    } : null,
    gpu: parseGpuView(body.gpu),
  };
}

function percent(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(0)}%`;
}

function mega(bytes: number | null): string {
  return bytes === null ? "—" : `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}

export default function LocalStatus() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<Monitor | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => {
      apiGet<unknown>("/inference/monitor").then((body) => { if (alive) setStatus(parseMonitor(body)); }).catch(() => { if (alive) setStatus(null); });
    };
    load();
    const timer = window.setInterval(load, 1500);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);
  const ramPercent = status?.process.ramPercent ?? share(status?.process.rssBytes ?? null, status?.hardware?.ramBytes ?? null);
  const vramPercent = status?.process.vramPercent ?? share(status?.process.vramBytes ?? null, status?.hardware?.vramBytes ?? null);
  const context = status?.session.contextPercent ?? 0;
  const acceleration = status ? accelerationText(status, t) : "";
  return (
    <div className="mx-auto max-w-3xl space-y-4" data-testid="local-monitor">
      <header>
        <h1 className="text-[15px] font-medium text-ink">{t("monitor.title")}</h1>
        <p className="mt-1 text-[13px] leading-5 text-ink-3">{status?.model ? status.model.label : t("monitor.idle")}</p>
      </header>
      {!status ? <p className="text-[13px] text-ink-3">{t("monitor.unavailable")}</p> : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Meter testId="monitor-cpu" label={t("monitor.cpu")} value={percent(status.process.cpuPercent)} width={status.process.cpuPercent ?? 0} />
          <Meter testId="monitor-ram" label={t("monitor.ram")} value={ramPercent === null ? mega(status.process.rssBytes) : `${ramPercent.toFixed(0)}% · ${mega(status.process.rssBytes)}`} width={ramPercent ?? 0} />
          <Meter testId="monitor-vram" label={t("monitor.vram")} value={vramPercent === null ? mega(status.process.vramBytes) : `${vramPercent.toFixed(0)}% · ${mega(status.process.vramBytes)}`} width={vramPercent ?? 0} />
          <Meter testId="monitor-tokens" label={t("monitor.tokens")} value={`${status.session.tokensPerSecond.toFixed(1)} ${t("monitor.perSecond")}`} width={Math.max(0, Math.min(100, status.session.tokensPerSecond))} />
          <Meter testId="monitor-total" label={t("monitor.total")} value={String(status.session.totalTokens)} width={0} />
          <Meter testId="monitor-context" label={t("monitor.context", { count: status.session.contextTokens || status.model?.contextTokens || 0 })} value={`${context.toFixed(0)}%`} width={context} />
          <Meter testId="monitor-gpu" label={t("monitor.accel")} value={acceleration} width={status.gpu && status.gpu.capacity > 0 ? (status.gpu.layers / status.gpu.capacity) * 100 : 0} />
        </div>
      )}
    </div>
  );
}

function accelerationText(status: Monitor, t: TFunction): string {
  const backend = status.gpu?.backend ?? status.hardware?.gpuBackend ?? "none";
  const detected = acceleratorName(backend, t);
  const device = status.hardware?.gpuName;
  const running = Boolean(status.gpu && backend !== "none" && status.gpu.preference !== "off" && status.gpu.layers > 0);
  if (!running) {
    const hardware = backend === "none" ? "" : ` · ${t("runtime.hardwareSeen", { name: device || detected })}`;
    return `${t("runtime.accelOff")}${hardware}`;
  }
  const mode = t(status.gpu?.preference === "gpu" ? "runtime.accelGpu" : "runtime.accelAuto");
  return `${device ? `${device} · ` : ""}${detected} · ${mode}`;
}

function share(used: number | null, total: number | null): number | null {
  if (used === null || total === null || total <= 0) return null;
  return Math.max(0, Math.min(100, (used / total) * 100));
}

function Meter({ label, value, width, testId }: { label: string; value: string; width: number; testId: string }) {
  return (
    <div className="border border-line bg-panel p-3" data-testid={testId}>
      <p className="text-[12px] text-ink-3">{label}</p>
      <p className="mt-1 font-mono text-[13px] text-ink">{value}</p>
      <div className="mt-2 h-1.5 overflow-hidden bg-raised"><div className="h-full bg-sky" style={{ width: `${Math.max(0, Math.min(100, width))}%` }} /></div>
    </div>
  );
}
