import i18n from "@/lib/i18n";

// The Electron backend requires the 256-bit session token in every local URL.
// Never send credentials to another origin or fall back to the export's /api service.
function apiBase(): string {
  const match = window.location.pathname.match(/^\/([a-f0-9]{64})\/?$/);
  if (!match || window.location.hostname !== "127.0.0.1" || window.location.protocol !== "http:") {
    throw new Error(i18n.t("api.session"));
  }
  return `/${match[1]}/api`;
}
function field(body: unknown, key: string): string | undefined {
  if (!body || typeof body !== "object" || !(key in body)) return undefined;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

/** Budget failures carry a machine-readable reason, so they can be shown in the UI language. */
function localizedMessage(status: number, body: unknown): string {
  const reason = field(body, "code") === "budget_error" ? field(body, "reason") : undefined;
  if (reason && i18n.exists(`budget.reasons.${reason}`)) return i18n.t(`budget.reasons.${reason}`);
  return field(body, "error") ?? i18n.t("api.failed", { status });
}

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown) {
    super(localizedMessage(status, body));
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
  /** Stable backend error code such as `budget_error`, `not_configured` or `busy`. */
  get code(): string | undefined { return field(this.body, "code"); }
  get reason(): string | undefined { return field(this.body, "reason"); }
}
async function request<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  if (!/^\/[a-z0-9/_-]+(?:\?[^#]*)?$/.test(path)) throw new Error(i18n.t("api.path"));
  const res = await fetch(`${apiBase()}${path}`, {
    method,
    headers: method === "GET" ? undefined : { "Content-Type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
  });
  const result: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, result);
  return result as T;
}
export const apiGet = <T>(path: string) => request<T>("GET", path);
export const apiPost = <T>(path: string, body?: unknown) => request<T>("POST", path, body);
export const apiDelete = <T>(path: string, body?: unknown) => request<T>("DELETE", path, body);
export async function apiUpload<T>(chatId:string, file:File, mime:string): Promise<T> {
  const query = new URLSearchParams({chatId, name:file.name, mime});
  const res = await fetch(`${apiBase()}/chats/upload?${query}`, {method:"POST", headers:{"Content-Type":"application/octet-stream"}, body:file, cache:"no-store", credentials:"omit", redirect:"error"});
  const result:unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, result);
  return result as T;
}
