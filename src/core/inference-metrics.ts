/**
 * Pure rates for the local runtime. Callers supply samples; nothing here
 * touches the disk, the process table or the network.
 */

export interface ByteSample {
  at: number;
  bytes: number;
}

export interface DownloadRate {
  bytesPerSecond: number;
  megabytesPerSecond: number;
  megabitsPerSecond: number;
}

const ZERO_RATE: DownloadRate = { bytesPerSecond: 0, megabytesPerSecond: 0, megabitsPerSecond: 0 };

/** Average throughput between the oldest and newest sample. One sample is not a speed. */
export function downloadSpeed(samples: readonly ByteSample[]): DownloadRate {
  if (samples.length < 2) return ZERO_RATE;
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (!first || !last) return ZERO_RATE;
  const seconds = (last.at - first.at) / 1000;
  if (!Number.isFinite(seconds) || seconds <= 0) return ZERO_RATE;
  const bytesPerSecond = (last.bytes - first.bytes) / seconds;
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return ZERO_RATE;
  return {
    bytesPerSecond,
    megabytesPerSecond: bytesPerSecond / (1024 * 1024),
    megabitsPerSecond: (bytesPerSecond * 8) / 1_000_000,
  };
}

/** Share of the machine one process used between two CPU-time readings. `null` until a second sample exists. */
export function processCpuPercent(deltaCpuSeconds: number, deltaWallSeconds: number, cores: number): number | null {
  if (!Number.isFinite(deltaCpuSeconds) || deltaCpuSeconds < 0) return null;
  if (!Number.isFinite(deltaWallSeconds) || deltaWallSeconds <= 0) return null;
  if (!Number.isFinite(cores) || cores < 1) return null;
  const percent = (deltaCpuSeconds / deltaWallSeconds) / cores * 100;
  if (!Number.isFinite(percent)) return null;
  return Math.max(0, Math.min(100, percent));
}

export function nextProcessCpu(
  previous: { at: number; cpuSeconds: number } | null,
  at: number,
  cpuSeconds: number,
  cores: number,
): { percent: number | null; mark: { at: number; cpuSeconds: number } } {
  const mark = { at, cpuSeconds };
  if (!previous) return { percent: null, mark };
  return { percent: processCpuPercent(cpuSeconds - previous.cpuSeconds, (at - previous.at) / 1000, cores), mark };
}

/** Output tokens per second for one completion. */
export function tokensPerSecond(tokens: number, durationMs: number): number {
  if (!Number.isFinite(tokens) || tokens < 0 || !Number.isFinite(durationMs) || durationMs <= 0) return 0;
  return tokens / (durationMs / 1000);
}

/** How much of the model context the latest prompt occupied, as 0–100. */
export function contextFillPercent(promptTokens: number, contextTokens: number): number {
  if (!Number.isFinite(promptTokens) || promptTokens <= 0 || !Number.isFinite(contextTokens) || contextTokens <= 0) return 0;
  return Math.max(0, Math.min(100, (promptTokens / contextTokens) * 100));
}

/** Share of a memory pool occupied by the local engine, as 0–100. `null` when either reading is missing. */
export function memoryPercent(usedBytes: number | null, totalBytes: number | null): number | null {
  if (usedBytes === null || totalBytes === null) return null;
  if (!Number.isFinite(usedBytes) || usedBytes < 0) return null;
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null;
  return Math.max(0, Math.min(100, (usedBytes / totalBytes) * 100));
}
