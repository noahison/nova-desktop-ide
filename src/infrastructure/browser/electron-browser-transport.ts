import { randomBytes } from "node:crypto";
import type { BrowserScrollDirection } from "../../core/browser-policy.js";
import { BrowserActionError, type BrowserTransport } from "./browser-controller.js";

interface BrowserCommand {
  operation: "navigate" | "collect" | "highlight" | "click" | "type" | "scroll" | "extract" | "close";
  url?: string;
  script?: string;
  uid?: string;
  text?: string;
  direction?: BrowserScrollDirection;
}

const SECRET_KEY = /cookie|password|authorization|token|secret/i;

function withoutSecretKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSecretKeys);
  if (!value || typeof value !== "object") return value;
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) continue;
    output[key] = withoutSecretKeys(entry);
  }
  return output;
}

function command(payload: BrowserCommand, timeoutMs: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = randomBytes(16).toString("hex");
    const timer = setTimeout(() => finish(new BrowserActionError("Die Browser-Sitzung hat nicht geantwortet.")), timeoutMs);
    function finish(error?: Error, result?: unknown): void {
      clearTimeout(timer);
      process.off("message", onMessage);
      if (error) reject(error);
      else resolve(result);
    }
    function onMessage(message: unknown): void {
      if (!message || typeof message !== "object") return;
      const reply = message as { type?: unknown; id?: unknown; ok?: unknown; result?: unknown };
      if (reply.type !== "browser-response" || reply.id !== id) return;
      if (reply.ok !== true) finish(new BrowserActionError("Die Browser-Aktion ist fehlgeschlagen."));
      else finish(undefined, withoutSecretKeys(reply.result));
    }
    process.on("message", onMessage);
    if (!process.connected || !process.send) {
      finish(new BrowserActionError("Der lokale Browser ist nicht verbunden."));
      return;
    }
    process.send({ type: "browser-request", id, ...payload }, (error) => {
      if (error) finish(new BrowserActionError("Der lokale Browser ist nicht verbunden."));
    });
  });
}

/** Asks the Electron main process to drive its bundled Chromium window. */
export function createProcessBrowserTransport(): BrowserTransport {
  return {
    available: Boolean(process.send),
    navigate: async (url) => { await command({ operation: "navigate", url }, 30_000); },
    collect: () => command({ operation: "collect" }, 15_000),
    highlight: async (script) => { await command({ operation: "highlight", script }, 15_000); },
    click: async (uid) => { await command({ operation: "click", uid }, 15_000); },
    type: async (uid, text) => { await command({ operation: "type", uid, text }, 15_000); },
    scroll: async (direction) => { await command({ operation: "scroll", direction }, 15_000); },
    extractText: async () => {
      const result = await command({ operation: "extract" }, 15_000);
      return typeof result === "string" ? result.slice(0, 4_000) : "";
    },
    close: async () => { await command({ operation: "close" }, 10_000); },
  };
}
