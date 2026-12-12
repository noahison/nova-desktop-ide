/**
 * Web search toggle persistence + source helpers.
 * Wired to internal/web-search-contract.md (bc-c473):
 * - Request: `webSearch?: boolean` on POST /chat (omit when off — same as false).
 * - Response: `sources?: { title, url }[]`, `webSearch?: { attempted, used, error? }`.
 * - Poll: GET /inference → activity.phase === "web_search"; optional activity.webResults count.
 * - Title: refresh GET /chats after first answer (backend assignChatTitle).
 *
 * Default for new users (no stored key): **false** (privacy / local-first).
 * Explicit `1` is the only opt-in. Explicit `0` stays off.
 */

import type { ChatSource, InferenceActivity } from '@/types/nova'

export type { ChatSource }
export const WEB_SEARCH_STORAGE_KEY = 'nova.chat.webSearch'

/** True when localStorage has an explicit preference (0 or 1). */
export function hasStoredWebSearchPreference(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return false
    const value = store.getItem(WEB_SEARCH_STORAGE_KEY)
    return value === '0' || value === '1'
  } catch {
    return false
  }
}

/** Default **false** when unset; honor saved `0`/`1`. Web search is opt-in. */
export function readWebSearchEnabled(storage?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
    if (!store) return false
    const value = store.getItem(WEB_SEARCH_STORAGE_KEY)
    if (value === null || value === undefined || value === '') return false
    return value === '1'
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

/**
 * Parse page-count from inference activity (contract may use `webResults`
 * or encode the count in `detail`).
 */
export function activityWebResultsCount(activity: InferenceActivity | null | undefined): number | null {
  if (!activity) return null
  const direct = (activity as { webResults?: unknown }).webResults
  if (typeof direct === 'number' && Number.isFinite(direct) && direct >= 0) {
    return Math.floor(direct)
  }
  if (typeof direct === 'string' && /^\d+$/.test(direct.trim())) {
    return Number.parseInt(direct.trim(), 10)
  }
  const detail = activity.detail
  if (typeof detail === 'string') {
    const match =
      detail.match(/(\d+)\s*(?:web)?(?:seite|seiten|page|pages|treffer|results?)/i) ||
      detail.match(/\b(\d+)\b/)
    if (match) {
      const n = Number.parseInt(match[1]!, 10)
      if (Number.isFinite(n) && n >= 0) return n
    }
  }
  return null
}

/** Detect soft web-search failure answers (HTTP 200, empty sources). */
export function isWebSearchFailureAnswer(
  text: string,
  meta?: { attempted?: boolean; used?: boolean; error?: string } | null,
): boolean {
  if (meta?.attempted && meta.used === false && (meta.error || text.trim())) {
    if (meta.error) return true
  }
  return /^Websuche konnte keine Ergebnisse abrufen/i.test(text.trim())
}
