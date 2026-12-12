import { useTranslation } from 'react-i18next'
import { GumCard } from '@/components/ui/GumCard'
import { cn } from '@/lib/cn'
import type { LocalEngine } from '@/lib/local-engine'
import { ColibriStatusPanel } from '@/components/models/ColibriStatusPanel'
import { isColibriRuntimeMissing } from '@/lib/local-engine'
import type { ColibriInfo } from '@/types/nova'

type Props = {
  value: LocalEngine
  busy?: boolean
  error?: string | null
  colibri?: ColibriInfo | null
  hardware?: string | null
  onChange: (engine: LocalEngine) => void
  className?: string
  /** Compact layout for settings cards. */
  compact?: boolean
}

export function LocalEngineSwitcher({
  value,
  busy = false,
  error = null,
  colibri = null,
  hardware = null,
  onChange,
  className,
  compact = false,
}: Props) {
  const { t } = useTranslation()

  return (
    <div className={cn('space-y-3', className)} data-testid="local-engine-switcher">
      <div className={cn('grid gap-2', compact ? 'sm:grid-cols-2' : 'md:grid-cols-2')}>
        <EngineOption
          selected={value === 'llama'}
          disabled={busy}
          title={t('models.engineLlama')}
          subtitle={t('models.engineLlamaHint')}
          testId="engine-option-llama"
          onSelect={() => onChange('llama')}
        />
        <EngineOption
          selected={value === 'colibri'}
          disabled={busy}
          title={t('models.engineColibri')}
          subtitle={t('models.engineColibriHint')}
          testId="engine-option-colibri"
          onSelect={() => onChange('colibri')}
        />
      </div>

      {busy ? (
        <p className="text-xs text-[var(--muted-strong)]" data-testid="engine-switch-loading" role="status">
          {t('models.engineSwitching')}
        </p>
      ) : null}

      <p className="text-xs text-[var(--muted)]" data-testid="colibri-pro-label">
        {t('models.engineColibriBadge')}
      </p>

      {error ? (
        <div
          className="rounded-md border border-red-500/35 bg-red-950/35 px-3 py-2 text-sm text-red-100"
          role="alert"
          data-testid="engine-switch-error"
        >
          {error}
        </div>
      ) : null}

      {value === 'colibri' || isColibriRuntimeMissing(colibri) ? (
        <ColibriStatusPanel colibri={colibri} hardware={hardware} />
      ) : (
        <p className="text-xs text-[var(--muted)]">{t('models.engineLlamaActiveHint')}</p>
      )}
    </div>
  )
}

function EngineOption({
  selected,
  disabled,
  title,
  subtitle,
  testId,
  onSelect,
}: {
  selected: boolean
  disabled: boolean
  title: string
  subtitle: string
  testId: string
  onSelect: () => void
}) {
  return (
    <GumCard
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      data-testid={testId}
      onClick={onSelect}
      className={cn(
        'flex min-w-0 flex-col items-start gap-1 rounded-lg border px-3 py-3 text-left transition duration-150',
        selected
          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg)]'
          : 'border-[var(--border)] bg-[var(--panel)] text-[var(--fg)] hover:border-white/20',
        disabled ? 'opacity-60' : '',
      )}
    >
      <span className="text-sm font-medium">{title}</span>
      <span className="text-xs text-[var(--muted)]">{subtitle}</span>
    </GumCard>
  )
}
