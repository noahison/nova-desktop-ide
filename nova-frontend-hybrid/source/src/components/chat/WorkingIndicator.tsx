import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChatPhaseId } from '@/lib/chat-phases'

export interface WorkingStep {
  id: ChatPhaseId
  label: string
}

interface WorkingIndicatorProps {
  /** Live status line while waiting for the assistant. */
  statusLabel: string
  steps: WorkingStep[]
  /** When true, show only the collapsible completed trail (answer already visible). */
  collapsed?: boolean
  /** Prefer static dot when reduced motion is requested. */
  reducedMotion?: boolean
  className?: string
}

export function WorkingIndicator({
  statusLabel,
  steps,
  collapsed = false,
  reducedMotion = false,
  className = '',
}: WorkingIndicatorProps) {
  const { t } = useTranslation()
  const statusId = useId()
  const [open, setOpen] = useState(false)

  if (collapsed) {
    if (steps.length === 0) return null
    return (
      <div className={`mx-auto w-full max-w-3xl px-1 ${className}`}>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-[11px] text-[var(--muted)] transition-colors hover:text-[var(--fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <span aria-hidden="true">{open ? '▾' : '▸'}</span>
          {t('chat.phase.stepsToggle')}
        </button>
        {open ? (
          <ol className="mt-1 space-y-0.5 border-l border-[var(--border)] pl-3 text-[11px] text-[var(--muted)]">
            {steps.map((step) => (
              <li key={step.id}>{step.label}</li>
            ))}
          </ol>
        ) : null}
      </div>
    )
  }

  return (
    <div
      className={`mx-auto flex w-full max-w-3xl items-start gap-3 px-1 py-2 ${className}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      aria-labelledby={statusId}
    >
      <span
        className={`mt-1.5 inline-flex h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--accent)] ${
          reducedMotion ? '' : 'nova-work-pulse'
        }`}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <p id={statusId} className="text-[13px] text-[var(--fg)]">
          {statusLabel}
        </p>
        {steps.length > 1 ? (
          <ol className="mt-1 space-y-0.5 text-[11px] text-[var(--muted)]">
            {steps.slice(0, -1).map((step) => (
              <li key={step.id} className="opacity-70">
                {step.label}
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </div>
  )
}

interface SendErrorBannerProps {
  message: string
  detail?: string
  onRetry: () => void
  onRestoreInput?: () => void
}

export function SendErrorBanner({ message, detail, onRetry, onRestoreInput }: SendErrorBannerProps) {
  const { t } = useTranslation()
  return (
    <div
      className="mx-auto w-full max-w-3xl rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-[13px] text-red-200"
      role="alert"
    >
      <p className="font-medium text-red-100">{message}</p>
      {detail ? (
        <p className="mt-1 break-words font-mono text-[11px] text-red-200/80">{detail}</p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md bg-red-500/20 px-2.5 py-1 text-[12px] font-medium text-red-50 transition-colors hover:bg-red-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          {t('chat.retrySend')}
        </button>
        {onRestoreInput ? (
          <button
            type="button"
            onClick={onRestoreInput}
            className="rounded-md px-2.5 py-1 text-[12px] text-red-100/90 transition-colors hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            {t('chat.restoreInput')}
          </button>
        ) : null}
      </div>
    </div>
  )
}
