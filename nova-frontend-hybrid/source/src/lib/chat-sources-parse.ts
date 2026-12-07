/**
 * Strip model-authored "Quellen" / "Sources" blocks from assistant text
 * and merge with API `sources` (dedupe by URL).
 */

import { normalizeChatSources, sourceDomain, type ChatSource } from '@/lib/web-search'

/** Heading that starts a trailing sources section (DE/EN + markdown variants). */
const SOURCES_HEADING_RE =
  /(?:^|\n)[ \t]*(?:#{1,6}[ \t]*)?(?:\*{1,2}|_{1,2})?(?:Quellen|Source|Sources|Referenzen|References|Citations)(?:\*{1,2}|_{1,2})?[ \t]*:?[ \t]*(?:\n|$)/gi

const MARKDOWN_LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi
const BARE_URL_RE = /(https?:\/\/[^\s)\]>"']+)/gi
const LIST_LINE_RE = /^\s*(?:[-*•]|\d+[.)])\s+/

function normalizeUrlKey(url: string): string {
  try {
    const u = new URL(url.trim())
    u.hash = ''
    let path = u.pathname
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)
    u.pathname = path
    return u.href.toLowerCase()
  } catch {
    return url.trim().replace(/\/+$/, '').toLowerCase()
  }
}

function extractLinksFromBlock(block: string): ChatSource[] {
  const found: ChatSource[] = []
  const seen = new Set<string>()

  const push = (title: string, url: string) => {
    const trimmed = url.trim().replace(/[.,;:!?)]+$/, '')
    if (!/^https?:\/\//i.test(trimmed)) return
    const key = normalizeUrlKey(trimmed)
    if (seen.has(key)) return
    seen.add(key)
    const cleanTitle = title.replace(/^["'([{]+|["')\]]+$/g, '').trim()
    found.push({
      title: cleanTitle || sourceDomain(trimmed),
      url: trimmed,
      domain: sourceDomain(trimmed),
    })
  }

  // Prefer markdown links first so bare-url pass can skip them.
  const mdConsumed = new Set<string>()
  let md: RegExpExecArray | null
  MARKDOWN_LINK_RE.lastIndex = 0
  while ((md = MARKDOWN_LINK_RE.exec(block)) !== null) {
    push(md[1] ?? '', md[2] ?? '')
    mdConsumed.add(normalizeUrlKey(md[2] ?? ''))
  }

  // Line-oriented: "- Title — https://…" / "1. Title: url"
  for (const rawLine of block.split(/\n/)) {
    const line = rawLine.replace(LIST_LINE_RE, '').trim()
    if (!line) continue
    const mdInLine = line.match(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/i)
    if (mdInLine) {
      push(mdInLine[1] ?? '', mdInLine[2] ?? '')
      continue
    }
    const urlMatch = line.match(/(https?:\/\/[^\s)\]>"']+)/i)
    if (!urlMatch) continue
    const url = urlMatch[1] ?? ''
    if (mdConsumed.has(normalizeUrlKey(url))) continue
    let title = line
      .replace(url, '')
      .replace(/^[-*•\d.)\s]+/, '')
      .replace(/\s*[–—|:·•]+\s*$/g, '')
      .trim()
    if (!title || title === url) title = sourceDomain(url)
    push(title, url)
  }

  // Any remaining bare URLs in the block.
  BARE_URL_RE.lastIndex = 0
  let bare: RegExpExecArray | null
  while ((bare = BARE_URL_RE.exec(block)) !== null) {
    const url = bare[1] ?? ''
    if (mdConsumed.has(normalizeUrlKey(url))) continue
    push(sourceDomain(url), url)
  }

  return found
}

/**
 * Find the last sources heading and treat everything after as a sources block
 * only when it looks like a list/links section (avoid mid-answer false positives).
 */
export function stripTrailingSourcesBlock(text: string): {
  displayText: string
  parsedSources: ChatSource[]
} {
  if (!text || !text.trim()) return { displayText: text ?? '', parsedSources: [] }

  SOURCES_HEADING_RE.lastIndex = 0
  let match: RegExpExecArray | null
  let last: RegExpExecArray | null = null
  while ((match = SOURCES_HEADING_RE.exec(text)) !== null) last = match
  if (!last || last.index == null) return { displayText: text, parsedSources: [] }

  const headingStart = last.index + (last[0].startsWith('\n') ? 1 : 0)
  // Only strip when the heading is in the last ~45% of the answer (trailing section).
  if (headingStart < text.length * 0.4 && text.length > 280) {
    return { displayText: text, parsedSources: [] }
  }

  const afterHeading = text.slice(last.index + last[0].length)
  // Require at least one URL or list-looking content after the heading.
  const hasUrl = /https?:\/\//i.test(afterHeading)
  const hasList = /^\s*(?:[-*•]|\d+[.)])/m.test(afterHeading)
  if (!hasUrl && !hasList) return { displayText: text, parsedSources: [] }

  // Reject if a large new prose paragraph follows without links (false heading).
  const firstPara = afterHeading.trim().split(/\n\n+/)[0] ?? ''
  if (!hasUrl && firstPara.length > 160 && !hasList) {
    return { displayText: text, parsedSources: [] }
  }

  const parsedSources = extractLinksFromBlock(afterHeading)
  const displayText = text.slice(0, headingStart).replace(/\s+$/u, '')
  return { displayText, parsedSources }
}

/** Dedupe by normalized URL; prefer a non-domain title when merging. */
export function mergeChatSources(...lists: Array<ChatSource[] | null | undefined>): ChatSource[] {
  const map = new Map<string, ChatSource>()
  for (const list of lists) {
    if (!list) continue
    for (const raw of list) {
      if (!raw?.url || !/^https?:\/\//i.test(raw.url)) continue
      const key = normalizeUrlKey(raw.url)
      const next: ChatSource = {
        title: raw.title?.trim() || sourceDomain(raw.url),
        url: raw.url.trim(),
        domain: raw.domain || sourceDomain(raw.url),
      }
      const prev = map.get(key)
      if (!prev) {
        map.set(key, next)
        continue
      }
      const prevIsDomain = prev.title === prev.domain || prev.title === sourceDomain(prev.url)
      const nextIsDomain = next.title === next.domain || next.title === sourceDomain(next.url)
      if (prevIsDomain && !nextIsDomain) map.set(key, next)
    }
  }
  return [...map.values()]
}

/** Prepare assistant bubble: strip trailing sources section + union with API sources. */
export function prepareAssistantDisplay(
  text: string,
  apiSources?: unknown,
): { displayText: string; sources: ChatSource[] } {
  const { displayText, parsedSources } = stripTrailingSourcesBlock(text)
  const api = normalizeChatSources(apiSources)
  return {
    displayText,
    sources: mergeChatSources(api, parsedSources),
  }
}
