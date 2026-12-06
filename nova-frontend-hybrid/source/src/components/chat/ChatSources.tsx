import { Link2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { openExternalUrl } from '@/services/bridge'
import { sourceDomain, type ChatSource } from '@/lib/web-search'

export function ChatSources({ sources }: { sources: ChatSource[] }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  if (!sources.length) return null

  return (
    <div
      className="relative mt-2 inline-block"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className="nova-gum inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--elevated)]/70 px-2.5 py-1 text-[11px] text-[var(--muted-strong)] transition hover:border-[var(--accent)] hover:text-[var(--fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        aria-expanded={open}
        data-testid="chat-sources"
        onClick={() => setOpen((value) => !value)}
      >
        <Link2 className="h-3 w-3" aria-hidden="true" />
        {t('chat.sources')} ({sources.length})
      </button>
      {open ? (
        <div
          role="dialog"
          className="absolute left-0 z-30 mt-1 w-[min(22rem,70vw)] rounded-lg border border-[var(--border)] bg-[var(--panel)] p-2 shadow-lg"
        >
          <ul className="flex max-h-56 flex-col gap-1 overflow-auto">
            {sources.map((source) => {
              const domain = sourceDomain(source.url, source.domain)
              return (
                <li key={`${source.url}-${source.title}`}>
                  <button
                    type="button"
                    className="flex w-full cursor-pointer flex-col rounded-md px-2 py-1.5 text-left hover:bg-[var(--elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    onClick={() => openExternalUrl(source.url)}
                  >
                    <span className="truncate text-[12px] font-medium text-[var(--fg)]">{source.title}</span>
                    <span className="truncate text-[11px] text-[var(--muted)]">{domain}</span>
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
