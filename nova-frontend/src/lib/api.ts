// The Electron backend requires the 256-bit session token in every local URL.
// Never send credentials to another origin or fall back to the export's /api service.
function apiBase(): string {
  const match = window.location.pathname.match(/^\/([a-f0-9]{64})\/?$/);
  if (!match || window.location.hostname !== "127.0.0.1" || window.location.protocol !== "http:") {
    throw new Error("Die lokale Desktop-Sitzung ist nicht verfügbar.");
  }
  return `/${match[1]}/api`;
}
export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown) {
    const message = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : `Lokale Anfrage fehlgeschlagen (HTTP ${status}).`;
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}
async function request<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  if (!/^\/[a-z0-9/_-]+(?:\?[^#]*)?$/.test(path)) throw new Error("Ungültiger API-Pfad.");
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
