import { ApiError } from '@/services/errors'
import { extractSessionToken, hasDesktopSessionPath } from '@/services/mode'

/** Resolve REST base for a live desktop session: `/${token}/api`. */
export function resolveDesktopApiBase(): string {
  const token = extractSessionToken()
  if (!token) {
    throw new ApiError(0, {
      error: 'Kein Desktop-Session-Token in der URL. Erwartet http://127.0.0.1:<port>/<64-hex>/',
      code: 'not_configured',
    })
  }
  // Auto-detection still requires 127.0.0.1 (contract). Forced desktop mode
  // (tests / overrides) may use the token path on localhost with a proxy.
  if (!hasDesktopSessionPath() && typeof window !== 'undefined') {
    const host = window.location.hostname
    if (host !== '127.0.0.1' && host !== 'localhost') {
      throw new ApiError(0, {
        error: 'Desktop-API nur auf 127.0.0.1 / localhost.',
        code: 'not_configured',
      })
    }
  }
  return `/${token}/api`
}

async function desktopRequest<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  if (!/^\/[a-z0-9/_-]+(?:\?[^#]*)?$/i.test(path)) {
    throw new ApiError(0, { error: 'Invalid API path.' })
  }

  const base = resolveDesktopApiBase()
  const res = await fetch(`${base}${path}`, {
    method,
    headers: method === 'GET' ? undefined : { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
  })
  const result: unknown = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, result)
  return result as T
}

export const electronGet = <T>(path: string) => desktopRequest<T>('GET', path)
export const electronPost = <T>(path: string, body?: unknown) => desktopRequest<T>('POST', path, body)
export const electronDelete = <T>(path: string, body?: unknown) => desktopRequest<T>('DELETE', path, body)

export async function electronUpload<T>(chatId: string, file: File, mime: string): Promise<T> {
  const base = resolveDesktopApiBase()
  const query = new URLSearchParams({ chatId, name: file.name, mime })
  const res = await fetch(`${base}/chats/upload?${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
  })
  const result: unknown = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, result)
  return result as T
}

/** Probe backend health via GET /status. */
export async function probeDesktopBackend(): Promise<boolean> {
  try {
    await electronGet('/status')
    return true
  } catch {
    return false
  }
}
