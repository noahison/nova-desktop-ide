import { Globe } from 'lucide-react'
import type { CSSProperties, MouseEvent as ReactMouseEvent, Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { useSubtleMagnetHover } from '@/components/ui/useSubtleMagnetHover'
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
  const magnet = useSubtleMagnetHover()

  return (
    <div className={cn('inline-flex max-w-full flex-col items-start gap-1', className)}>
      <div className="inline-flex items-center gap-1">
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={t('chat.web')}
          title={enabled ? t('chat.webNetwork') : t('chat.webLocalOnly')}
          data-testid={testId}
          data-web-search={enabled ? 'on' : 'off'}
          ref={magnet.ref as Ref<HTMLButtonElement>}
          onClick={() => onChange(!enabled)}
          onKeyDown={(event) => {
            if (event.key === ' ' || event.key === 'Enter') {
              event.preventDefault()
              onChange(!enabled)
            }
          }}
          className={cn(
            magnet.className,
            'inline-flex items-center gap-1.5 rounded-md border text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
            compact ? 'px-2 py-1.5' : 'px-2 py-1',
            enabled
              ? 'border-amber-400/70 bg-amber-500/15 text-[var(--fg)]'
              : 'border-[var(--border)] bg-transparent text-[var(--muted)] hover:text-[var(--fg)]',
          )}
          style={magnet.style as CSSProperties}
          onMouseMove={(event: ReactMouseEvent<HTMLButtonElement>) => magnet.onMouseMove(event)}
          onMouseLeave={() => magnet.onMouseLeave()}
        >
          <Globe className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{enabled ? t('chat.webOn') : t('chat.webOff')}</span>
        </button>
        {showInfo ? <InfoPopover label={t('chat.web')}>{t('info.web')}</InfoPopover> : null}
      </div>
      <p
        data-testid={`${testId}-status`}
        className={cn(
          'max-w-[18rem] text-[11px] leading-snug',
          enabled ? 'text-amber-200' : 'text-[var(--muted)]',
        )}
      >
        {enabled ? t('chat.webNetwork') : t('chat.webLocalOnly')}
      </p>
    </div>
  )
}
