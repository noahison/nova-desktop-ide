/**
 * Messages between the Electron main process and the forked desktop backend.
 * Everything arriving over IPC is untrusted until it passes these guards.
 */

export type BackendMessage =
  | { type: "desktop-ready"; port: number; sqliteVerified: boolean; vaultVerified: boolean }
  | { type: "desktop-monitor-status"; active: boolean }
  | { type: "desktop-notification"; message: string }
  | { type: "vault-request"; id: string; operation: unknown; value: unknown };

export type MainMessage =
  | { type: "vault-response"; id: string; ok: boolean; result: unknown }
  | { type: "desktop-monitor-set"; active: boolean };

export const MAX_NOTIFICATION_LENGTH = 200;
const VAULT_REQUEST_ID = /^[a-f0-9]{32}$/;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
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
    default:
      return null;
  }
}
