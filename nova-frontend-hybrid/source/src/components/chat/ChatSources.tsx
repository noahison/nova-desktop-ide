import { ExternalLink } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { openExternalUrl } from '@/services/bridge'
import { sourceDomain, type ChatSource } from '@/lib/web-search'
import { cn } from '@/lib/cn'

export function ChatSources({ sources }: { sources: ChatSource[] }) {
  const { t } = useTranslation()
  const panelId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const hoverTimer = useRef<number | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onDoc = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDoc)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDoc)
    }
  }, [open])

  useEffect(
    () => () => {
      if (hoverTimer.current != null) window.clearTimeout(hoverTimer.current)
    },
    [],
  )

  if (!sources.length) return null

  const label = t('chat.sourcesCount', { count: sources.length })

  function openSoon() {
    if (hoverTimer.current != null) window.clearTimeout(hoverTimer.current)
    hoverTimer.current = window.setTimeout(() => setOpen(true), 80)
  }

  function closeSoon() {
    if (hoverTimer.current != null) window.clearTimeout(hoverTimer.current)
    hoverTimer.current = window.setTimeout(() => setOpen(false), 160)
  }

  return (
    <div
      ref={rootRef}
      className="relative mt-2 inline-flex"
      data-testid="chat-sources"
      onMouseEnter={openSoon}
      onMouseLeave={closeSoon}
    >
      <button
        type="button"
        className={cn(
          'inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--elevated)] px-2 py-1 text-[12px] font-medium text-[var(--muted-strong)] transition-colors',
          'hover:border-[var(--accent)]/40 hover:text-[var(--fg)]',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
          open ? 'border-[var(--accent)]/40 text-[var(--fg)]' : '',
        )}
        aria-expanded={open}
        aria-controls={panelId}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        <ExternalLink className="h-3 w-3 opacity-70" aria-hidden="true" />
        {label}
      </button>

      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label={label}
          className="absolute left-0 top-[calc(100%+6px)] z-40 w-[min(18rem,calc(100vw-2rem))] rounded-lg border border-[var(--border)] bg-[var(--panel)] p-2 shadow-xl fade-in"
          onMouseEnter={openSoon}
          onMouseLeave={closeSoon}
        >
          <ul className="flex max-h-56 flex-col gap-0.5 overflow-auto">
            {sources.map((source) => {
              const domain = sourceDomain(source.url, source.domain)
              return (
                <li key={normalizeKey(source.url)}>
                  <button
                    type="button"
                    className="group flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-[var(--elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    title={source.url}
                    onClick={() => openExternalUrl(source.url)}
                  >
                    <ExternalLink
                      className="mt-0.5 h-3 w-3 shrink-0 text-[var(--accent)] opacity-80"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium text-[var(--fg)]">
                        {source.title}
                      </span>
                      <span className="block truncate text-[11px] text-[var(--muted)]">{domain}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function normalizeKey(url: string): string {
  return url.trim().toLowerCase()
}
