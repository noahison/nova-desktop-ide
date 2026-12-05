import { Globe } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { cn } from '@/lib/cn'

interface WebSearchToggleProps {
  enabled: boolean
  onChange: (enabled: boolean) => void
  /** Show the info popover next to the switch (desktop chat bar). */
  showInfo?: boolean
  className?: string
  testId?: string
  compact?: boolean
}

export function WebSearchToggle({
  enabled,
  onChange,
  showInfo = true,
  className = '',
  testId = 'web-search-toggle',
  compact = false,
}: WebSearchToggleProps) {
  const { t } = useTranslation()

  return (
    <div className={cn('inline-flex items-center gap-1', className)}>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={t('chat.web')}
        title={t('chat.webInfo')}
        data-testid={testId}
        onClick={() => onChange(!enabled)}
        onKeyDown={(event) => {
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault()
            onChange(!enabled)
          }
        }}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-md border text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
          compact ? 'px-2 py-1.5' : 'px-2 py-1',
          enabled
            ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--fg)]'
            : 'border-[var(--border)] bg-transparent text-[var(--muted)] hover:text-[var(--fg)]',
        )}
      >
        <Globe className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{t('chat.web')}</span>
      </button>
      {showInfo ? <InfoPopover label={t('chat.web')}>{t('info.web')}</InfoPopover> : null}
    </div>
  )
}
