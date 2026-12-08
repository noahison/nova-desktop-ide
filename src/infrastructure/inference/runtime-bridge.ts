import { randomBytes } from "node:crypto";
import { InferenceRuntimeError, isLoopbackBaseUrl } from "../../core/inference-runtime.js";
import type { LocalRuntimeController, LocalRuntimeStatus, RuntimeMetrics } from "./inference-coordinator.js";

const PHASES = new Set<LocalRuntimeStatus["phase"]>(["ready", "stopped", "missing_binary", "unhealthy", "starting"]);

export function parseRuntimeStatus(value: unknown): LocalRuntimeStatus | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.phase !== "string" || !PHASES.has(record.phase as LocalRuntimeStatus["phase"])) return null;
  const phase = record.phase as LocalRuntimeStatus["phase"];
  const port = record.port === null ? null : typeof record.port === "number" && Number.isInteger(record.port) && record.port > 0 && record.port <= 65535 ? record.port : undefined;
  if (port === undefined) return null;
  const baseUrl = record.baseUrl === null ? null : typeof record.baseUrl === "string" && isLoopbackBaseUrl(record.baseUrl) ? record.baseUrl.replace(/\/+$/, "") : undefined;
  if (baseUrl === undefined) return null;
  if (phase === "ready" && (port === null || baseUrl === null)) return null;
  const detail = typeof record.detail === "string" && record.detail.trim() ? record.detail.trim().slice(0, 1200) : record.detail === null ? null : undefined;
  return detail === undefined ? { phase, port, baseUrl } : { phase, port, baseUrl, detail };
}

function ask(
  operation: "start" | "stop" | "status" | "inspect",
  timeoutMs: number,
  modelPath?: string,
  contextTokens?: number,
  gpuLayers?: number,
  vramBytes?: number | null,
  engine: "llama" | "colibri" = "llama",
): Promise<LocalRuntimeStatus> {
  return new Promise((resolve, reject) => {
    const id = randomBytes(16).toString("hex");
    const timer = setTimeout(() => finish(new InferenceRuntimeError("runtime_unavailable")), timeoutMs);
    function finish(error?: Error, status?: LocalRuntimeStatus): void {
      clearTimeout(timer);
      process.off("message", onMessage);
      if (error) reject(error);
      else if (status) resolve(status);
      else reject(new InferenceRuntimeError("runtime_unhealthy"));
    }
    function onMessage(message: unknown): void {
      if (!message || typeof message !== "object") return;
      const reply = message as { type?: unknown; id?: unknown; result?: unknown };
      if (reply.type !== "runtime-response" || reply.id !== id) return;
      const status = parseRuntimeStatus(reply.result);
      finish(status ? undefined : new InferenceRuntimeError("runtime_unhealthy"), status ?? undefined);
    }
    process.on("message", onMessage);
    if (!process.connected || !process.send) {
      finish(new InferenceRuntimeError("runtime_unavailable"));
      return;
    }
    const request = {
      type: "runtime-request",
      id,
      operation,
      modelPath,
      contextTokens,
      engine,
      ...(typeof gpuLayers === "number" ? { gpuLayers } : {}),
      ...(typeof vramBytes === "number" && Number.isInteger(vramBytes) && vramBytes > 0 ? { vramBytes } : {}),
    };
    process.send(request, (error) => {
      if (error) finish(new InferenceRuntimeError("runtime_unavailable"));
    });
  });
}

function parseMetrics(value: unknown): RuntimeMetrics {
  const empty: RuntimeMetrics = { cpuPercent: null, rssBytes: null, vramBytes: null };
  if (!value || typeof value !== "object") return empty;
  const record = value as Record<string, unknown>;
  const num = (key: string) => typeof record[key] === "number" && Number.isFinite(record[key]) ? record[key] : null;
  return { cpuPercent: num("cpuPercent"), rssBytes: num("rssBytes"), vramBytes: num("vramBytes") };
}

function askMetrics(): Promise<RuntimeMetrics> {
  return new Promise((resolve) => {
    const id = randomBytes(16).toString("hex");
    const timer = setTimeout(() => finish(), 2_000);
    function finish(status?: RuntimeMetrics): void {
      clearTimeout(timer);
      process.off("message", onMessage);
      resolve(status ?? { cpuPercent: null, rssBytes: null, vramBytes: null });
    }
    function onMessage(message: unknown): void {
      if (!message || typeof message !== "object") return;
      const reply = message as { type?: unknown; id?: unknown; result?: unknown };
      if (reply.type !== "runtime-response" || reply.id !== id) return;
      finish(parseMetrics(reply.result));
    }
    process.on("message", onMessage);
    if (!process.connected || !process.send) { finish(); return; }
    process.send({ type: "runtime-request", id, operation: "metrics" }, (error) => { if (error) finish(); });
  });
}

/** Talks to the Electron main process, which is the only place that may spawn llama-server / Colibri. */
export function createProcessRuntimeController(getEngine: () => "llama" | "colibri" | Promise<"llama" | "colibri"> = () => "llama"): LocalRuntimeController {
  const engine = async () => {
    const value = await getEngine();
    return value === "colibri" ? "colibri" : "llama";
  };
  return {
    start: async (modelPath, contextTokens, gpuLayers, vramBytes) => ask("start", 120_000, modelPath, contextTokens, gpuLayers, vramBytes, await engine()),
    stop: async () => ask("stop", 10_000, undefined, undefined, undefined, undefined, await engine()),
    status: async () => ask("status", 2_000, undefined, undefined, undefined, undefined, await engine()),
    inspect: async () => ask("inspect", 2_000, undefined, undefined, undefined, undefined, await engine()),
    metrics: () => askMetrics(),
  };
}
