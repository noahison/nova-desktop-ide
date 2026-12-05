/**
 * Web search toggle persistence + source helpers.
 * Wired to internal/web-search-contract.md (bc-c473):
 * - Request: `webSearch?: boolean` on POST /chat (omit when off — same as false).
 * - Response: `sources?: { title, url }[]`, `webSearch?: { attempted, used, error? }`.
 * - Poll: GET /inference → activity.phase === "web_search".
 * - Title: refresh GET /chats after first answer (backend assignChatTitle); no title in POST /chat body.
 */

import type { ChatSource } from '@/types/nova'

export type { ChatSource }
export const WEB_SEARCH_STORAGE_KEY = 'nova.chat.webSearch'

export function readWebSearchEnabled(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return false
    return store.getItem(WEB_SEARCH_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function writeWebSearchEnabled(
  enabled: boolean,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return
    store.setItem(WEB_SEARCH_STORAGE_KEY, enabled ? '1' : '0')
  } catch {
    /* private mode / unavailable */
  }
}

/** Include `webSearch: true` only when the toggle is on — never send false noise. */
export function chatRequestWebSearchFlag(enabled: boolean): { webSearch?: true } {
  return enabled ? { webSearch: true } : {}
}

export function sourceDomain(url: string, fallback?: string): string {
  if (fallback?.trim()) return fallback.trim()
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return url
  }
}

export function normalizeChatSources(raw: unknown): ChatSource[] {
  if (!Array.isArray(raw)) return []
  const out: ChatSource[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const url = typeof rec.url === 'string' ? rec.url.trim() : ''
    if (!/^https?:\/\//i.test(url)) continue
    const title =
      (typeof rec.title === 'string' && rec.title.trim()) ||
      (typeof rec.name === 'string' && rec.name.trim()) ||
      sourceDomain(url)
    const domain = typeof rec.domain === 'string' ? rec.domain : sourceDomain(url)
    out.push({ title, url, domain })
  }
  return out
}

export function isSafeExternalUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim())
}
