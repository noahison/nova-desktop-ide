/**
 * Pure input guards shared by the desktop API, repositories and providers.
 * This module must stay free of I/O so it can be reused by every layer.
 */

/** Matches the identifier shape produced by `crypto.randomUUID()` (kept intentionally permissive). */
export const UUID_PATTERN = /^[0-9a-f-]{36}$/;
/** Provider model identifiers, e.g. `gpt-4o`, `openrouter/free`, `vendor/model:free`. */
export const MODEL_ID_PATTERN = /^[A-Za-z0-9._:/-]{1,120}$/;
export const DEFAULT_MODEL = "gpt-4o";
export const DEFAULT_BASE_URL = "https://api.openai.com/v1";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function isModelId(value: unknown): value is string {
  return typeof value === "string" && MODEL_ID_PATTERN.test(value);
}

/** True when every key of `input` is listed in `allowed` (missing keys are fine). */
export function hasOnlyKeys(input: object, allowed: readonly string[]): boolean {
  return Object.keys(input).every((key) => allowed.includes(key));
}

/** True when `input` has exactly one key and it is `key`. */
export function hasSingleKey(input: object, key: string): boolean {
  const keys = Object.keys(input);
  return keys.length === 1 && keys[0] === key;
}

export function isBoundedText(value: unknown, max: number, options: { allowEmpty?: boolean } = {}): value is string {
  if (typeof value !== "string" || value.length > max || value.includes("\0")) return false;
  return options.allowEmpty === true || value.trim().length > 0;
}

export function isFiniteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

/** Builds a `%term%` pattern for `LIKE ? ESCAPE '\'` with user wildcards neutralised. */
export function likePattern(query: string, maxLength = 100): string {
  return `%${query.slice(0, maxLength).replace(/[\\%_]/g, "\\$&")}%`;
}

/** The configured model, then the environment default, then the product default. */
export function resolveModel(configured: string | undefined, env: Readonly<Record<string, string | undefined>>): string {
  return configured || env.OPENAI_MODEL || DEFAULT_MODEL;
}

export type BaseUrlIssue = "invalid" | "credentials" | "insecure";

/**
 * Provider endpoints must be HTTPS without credentials, query or fragment;
 * plain HTTP is accepted only for loopback hosts.
 */
export function checkProviderBaseUrl(raw: string): BaseUrlIssue | null {
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return "invalid"; }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return "credentials";
  const loopbackHttp = parsed.protocol === "http:" && LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
  if (parsed.protocol !== "https:" && !loopbackHttp) return "insecure";
  return null;
}
