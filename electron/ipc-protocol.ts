/**
 * Messages between the Electron main process and the forked desktop backend.
 * Everything arriving over IPC is untrusted until it passes these guards.
 */

export type BackendMessage =
  | { type: "desktop-ready"; port: number; sqliteVerified: boolean; vaultVerified: boolean }
  | { type: "desktop-monitor-status"; active: boolean }
  | { type: "desktop-notification"; message: string }
  | { type: "vault-request"; id: string; operation: unknown; value: unknown }
  | { type: "runtime-request"; id: string; operation: "start" | "stop" | "status" | "metrics" | "inspect"; modelPath?: string; contextTokens?: number; gpuLayers?: number; vramBytes?: number; engine?: "llama" | "colibri" }
  | { type: "browser-request"; id: string; operation: "navigate" | "collect" | "highlight" | "click" | "type" | "scroll" | "extract" | "close"; url?: string; script?: string; uid?: string; text?: string; direction?: "up" | "down" };

export type MainMessage =
  | { type: "vault-response"; id: string; ok: boolean; result: unknown }
  | { type: "runtime-response"; id: string; ok: boolean; result: unknown }
  | { type: "browser-response"; id: string; ok: boolean; result: unknown }
  | { type: "desktop-monitor-set"; active: boolean };

export const MAX_NOTIFICATION_LENGTH = 200;
const VAULT_REQUEST_ID = /^[a-f0-9]{32}$/;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

const BROWSER_UID = /^n[0-9]{1,4}$/;

function bounded(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= max && !/[\r\n\0]/.test(value) ? value : undefined;
}

function parseBrowserRequest(message: Record<string, unknown>): BackendMessage | null {
  if (typeof message.id !== "string" || !VAULT_REQUEST_ID.test(message.id)) return null;
  const id = message.id;
  switch (message.operation) {
    case "collect":
    case "extract":
    case "close":
      return { type: "browser-request", id, operation: message.operation };
    case "navigate": {
      const url = bounded(message.url, 2_000);
      return url ? { type: "browser-request", id, operation: "navigate", url } : null;
    }
    case "highlight": {
      const script = typeof message.script === "string" && message.script.startsWith("/* nova-browser-highlight */") && message.script.length <= 200_000 ? message.script : undefined;
      return script ? { type: "browser-request", id, operation: "highlight", script } : null;
    }
    case "click": {
      const uid = typeof message.uid === "string" && BROWSER_UID.test(message.uid) ? message.uid : undefined;
      return uid ? { type: "browser-request", id, operation: "click", uid } : null;
    }
    case "type": {
      const uid = typeof message.uid === "string" && BROWSER_UID.test(message.uid) ? message.uid : undefined;
      const text = bounded(message.text, 2_000);
      return uid && text ? { type: "browser-request", id, operation: "type", uid, text } : null;
    }
    case "scroll":
      return message.direction === "up" || message.direction === "down" ? { type: "browser-request", id, operation: "scroll", direction: message.direction } : null;
    default:
      return null;
  }
}

/** Returns a validated backend message, or `null` for anything malformed or unknown. */
export function parseBackendMessage(value: unknown): BackendMessage | null {
  const message = record(value);
  if (!message) return null;
  switch (message.type) {
    case "desktop-ready": {
      const port = message.port;
      if (typeof port !== "number" || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
      return { type: "desktop-ready", port, sqliteVerified: message.sqliteVerified === true, vaultVerified: message.vaultVerified === true };
    }
    case "desktop-monitor-status": {
      const active = record(message.status)?.active;
      return typeof active === "boolean" ? { type: "desktop-monitor-status", active } : null;
    }
    case "desktop-notification":
      return typeof message.message === "string" && message.message.length <= MAX_NOTIFICATION_LENGTH ? { type: "desktop-notification", message: message.message } : null;
    case "vault-request":
      return typeof message.id === "string" && VAULT_REQUEST_ID.test(message.id) ? { type: "vault-request", id: message.id, operation: message.operation, value: message.value } : null;
    case "runtime-request": {
      if (typeof message.id !== "string" || !VAULT_REQUEST_ID.test(message.id)) return null;
      const operation = message.operation;
      if (operation !== "start" && operation !== "stop" && operation !== "status" && operation !== "metrics" && operation !== "inspect") return null;
      let modelPath: string | undefined;
      if (message.modelPath !== undefined) {
        if (typeof message.modelPath !== "string" || message.modelPath.length === 0 || message.modelPath.length > 1024 || /[\r\n\0]/.test(message.modelPath)) return null;
        modelPath = message.modelPath;
      }
      if (operation === "start" && !modelPath) return null;
      let contextTokens: number | undefined;
      if (message.contextTokens !== undefined) {
        if (typeof message.contextTokens !== "number" || !Number.isInteger(message.contextTokens) || message.contextTokens < 512 || message.contextTokens > 32768) return null;
        contextTokens = message.contextTokens;
      }
      let gpuLayers: number | undefined;
      if (message.gpuLayers !== undefined) {
        if (typeof message.gpuLayers !== "number" || !Number.isInteger(message.gpuLayers) || message.gpuLayers < 0 || message.gpuLayers > 999) return null;
        gpuLayers = message.gpuLayers;
      }
      let vramBytes: number | undefined;
      if (message.vramBytes !== undefined) {
        if (typeof message.vramBytes !== "number" || !Number.isInteger(message.vramBytes) || message.vramBytes <= 0 || message.vramBytes > 1024 ** 4) return null;
        vramBytes = message.vramBytes;
      }
      let engine: "llama" | "colibri" | undefined;
      if (message.engine !== undefined) {
        if (message.engine !== "llama" && message.engine !== "colibri") return null;
        engine = message.engine;
      }
      return { type: "runtime-request", id: message.id, operation, modelPath, contextTokens, ...(gpuLayers !== undefined ? { gpuLayers } : {}), ...(vramBytes !== undefined ? { vramBytes } : {}), ...(engine !== undefined ? { engine } : {}) };
    }
    case "browser-request":
      return parseBrowserRequest(message);
    default:
      return null;
  }
}
