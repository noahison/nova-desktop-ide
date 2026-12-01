/**
 * Pure limits for the desktop browser agent. Navigation stays on public
 * web addresses, and log lines never carry typed text or cookies.
 */

export const MAX_BROWSER_TASK_LENGTH = 2_000;
export const MAX_BROWSER_TEXT_LENGTH = 2_000;
export const MAX_BROWSER_URL_LENGTH = 2_000;
export const MAX_BROWSER_STEPS = 8;
export const MAX_BROWSER_EXTRACT_CHARS = 4_000;
export const MAX_BROWSER_ELEMENTS = 200;

export type BrowserUrlIssue = "invalid" | "credentials" | "blocked";
export type BrowserScrollDirection = "up" | "down";

const BLOCKED_PROTOCOLS = new Set(["javascript:", "data:", "file:", "chrome:", "edge:", "about:", "blob:", "view-source:"]);

/** http(s) only, without embedded credentials. Query strings are allowed; logs must still omit them. */
export function checkBrowserUrl(raw: string): BrowserUrlIssue | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_BROWSER_URL_LENGTH || /[\r\n\0\s]/.test(raw)) return "invalid";
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return "invalid"; }
  if (BLOCKED_PROTOCOLS.has(parsed.protocol)) return "blocked";
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "blocked";
  if (parsed.username || parsed.password) return "credentials";
  if (!parsed.hostname || parsed.hostname.includes("\\")) return "invalid";
  return null;
}

export function isBrowserScrollDirection(value: unknown): value is BrowserScrollDirection {
  return value === "up" || value === "down";
}

/** A stable, secret-free line for the desktop event log. */
export function browserLogLine(action: "navigate" | "click" | "type" | "scroll" | "extract" | "done"): string {
  switch (action) {
    case "navigate": return "Browser: Seite geöffnet.";
    case "click": return "Browser: Element angeklickt.";
    case "type": return "Browser: Text eingegeben.";
    case "scroll": return "Browser: Seite bewegt.";
    case "extract": return "Browser: Text gelesen.";
    case "done": return "Browser-Auftrag abgeschlossen.";
  }
}
