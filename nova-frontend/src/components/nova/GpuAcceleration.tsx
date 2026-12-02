import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";

export type GpuPreference = "auto" | "gpu" | "off";

export interface GpuView {
  backend: "cuda" | "metal" | "none";
  preference: GpuPreference;
  layers: number;
  capacity: number;
}

export function parseGpuView(value: unknown): GpuView | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const backend = item.backend === "cuda" || item.backend === "metal" || item.backend === "none" ? item.backend : null;
  if (!backend) return null;
  const preference: GpuPreference = item.preference === "gpu" || (typeof item.preference === "number" && item.preference > 0)
    ? "gpu"
    : item.preference === "off" || item.preference === 0
      ? "off"
      : "auto";
  const layers = integer(item.layers);
  const capacity = integer(item.capacity) || layers;
  return { backend, preference, layers, capacity };
}

function integer(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 256 ? value : 0;
}

export function acceleratorName(backend: GpuView["backend"], t: TFunction): string {
  if (backend === "cuda") return t("runtime.accelCuda");
  if (backend === "metal") return t("runtime.accelMetal");
  return t("runtime.accelCpu");
}

export function acceleratorSummary(gpu: GpuView | null, t: TFunction): string {
  const backend = gpu?.backend ?? "none";
  const running = gpu && backend !== "none" && gpu.preference !== "off" && gpu.layers > 0;
  if (!running) return `${t("runtime.accel")}: ${t("runtime.accelOff")}`;
  const mode = gpu.preference === "gpu" ? t("runtime.accelGpu") : t("runtime.accelAuto");
  return `${t("runtime.accel")}: ${acceleratorName(backend, t)} · ${mode}`;
}

const OPTIONS = [
  { id: "auto", testId: "gpu-accel-auto", label: "runtime.accelAuto", detail: "runtime.accelAutoDetail" },
  { id: "gpu", testId: "gpu-accel-gpu", label: "runtime.accelGpu", detail: "runtime.accelGpuDetail" },
  { id: "off", testId: "gpu-accel-off", label: "runtime.accelOff", detail: "runtime.accelOffDetail" },
] as const;

export function GpuAcceleration({ gpu, onChange }: { gpu: GpuView; onChange: (preference: GpuPreference) => Promise<void> | void }) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  const available = gpu.backend !== "none";
  async function commit(preference: GpuPreference) {
    if (pending || preference === gpu.preference) return;
    if (preference === "gpu" && !available) return;
    setPending(true);
    try { await onChange(preference); }
    catch { /* the previous choice stays; the caller can surface the failure */ }
    finally { setPending(false); }
  }
  return (
    <div className="mt-3 space-y-3" data-testid="gpu-accel">
      <p className="font-mono text-[12px] text-ink-body" data-testid="gpu-accel-status">{acceleratorSummary(gpu, t)}</p>
      <p className="text-[13px] leading-5 text-ink-body" data-testid="gpu-hardware">{t("runtime.hardwareSeen", { name: acceleratorName(gpu.backend, t) })}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {OPTIONS.map((option) => {
          const selected = gpu.preference === option.id;
          const disabled = pending || (option.id === "gpu" && !available);
          return (
            <button
              key={option.id}
              type="button"
              data-testid={option.testId}
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => void commit(option.id)}
              className={`rounded-md border px-3 py-2 text-left disabled:opacity-40 ${selected ? "border-ink bg-ink text-page" : "border-line bg-page text-ink hover:bg-raised"}`}
            >
              <span className="block text-[13px] font-medium">{t(option.label)}</span>
              <span className={`mt-1 block text-[13px] leading-5 ${selected ? "text-page/80" : "text-ink-body"}`}>{t(option.detail)}</span>
            </button>
          );
        })}
      </div>
      {available ? null : <p className="text-[13px] leading-5 text-ink-body">{t("runtime.accelNone")}</p>}
    </div>
  );
}
