import { ExternalLink } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { openExternalUrl } from '@/services/bridge'
import { sourceDomain, type ChatSource } from '@/lib/web-search'

export function ChatSources({ sources }: { sources: ChatSource[] }) {
  const { t } = useTranslation()
  if (!sources.length) return null

  return (
    <div className="mt-1.5 rounded-md border border-[var(--border)] bg-[var(--elevated)]/50 px-2.5 py-2" data-testid="chat-sources">
      <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-[var(--muted)]">
        {t('chat.sources')}
      </div>
      <ul className="flex flex-col gap-1">
        {sources.map((source) => {
          const domain = sourceDomain(source.url, source.domain)
          return (
            <li key={`${source.url}-${source.title}`}>
              <button
                type="button"
                className="group inline-flex max-w-full items-center gap-1.5 text-left text-[12px] text-[var(--accent)] transition-colors hover:text-[var(--fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                title={source.url}
                onClick={() => openExternalUrl(source.url)}
              >
                <ExternalLink className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                <span className="min-w-0 truncate font-medium">{source.title}</span>
                <span className="shrink-0 text-[11px] text-[var(--muted)] group-hover:text-[var(--muted-strong)]">
                  {domain}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
