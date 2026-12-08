import { useTranslation } from 'react-i18next'
import { colibriFitLabelKey, isColibriRuntimeMissing } from '@/lib/local-engine'
import type { ColibriInfo } from '@/types/nova'
import { cn } from '@/lib/cn'

type Props = {
  colibri?: ColibriInfo | null
  hardware?: string | null
}

export function ColibriStatusPanel({ colibri, hardware }: Props) {
  const { t } = useTranslation()
  const runtimeMissing = isColibriRuntimeMissing(colibri)
  const plan = colibri?.plan
  const fit = plan?.fit ?? 'unknown'
  const missingParts = colibri?.runtimeMissing ?? []
  const notes = plan?.notes ?? []

  return (
    <div
      className="rounded-lg border border-[var(--border)] bg-[var(--elevated)] px-3 py-3"
      data-testid="colibri-status-panel"
    >
      <div className="text-sm font-medium text-[var(--fg)]">{t('models.colibriStatusTitle')}</div>

      {runtimeMissing ? (
        <div
          className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-sm text-amber-50"
          role="alert"
          data-testid="colibri-runtime-missing"
        >
          <div className="font-medium">{t('models.colibriRuntimeMissingTitle')}</div>
          <p className="mt-1 text-xs text-amber-100/90">
            {colibri?.message?.trim() || t('models.colibriRuntimeMissingBody')}
          </p>
          {missingParts.length ? (
            <p className="mt-1 text-[11px] text-amber-100/80" data-testid="colibri-runtime-missing-parts">
              {t('models.colibriRuntimeMissingParts')}: {missingParts.join(', ')}
            </p>
          ) : null}
        </div>
      ) : null}

      <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
        <StatusRow label={t('models.colibriMode')} value={plan?.mode?.trim() || t('models.colibriModeUnknown')} />
        <StatusRow
          label={t('models.colibriHardware')}
          value={hardware?.trim() || plan?.gpu?.trim() || '—'}
        />
        <StatusRow
          label={t('models.colibriVram')}
          value={plan?.vramGb != null ? `${plan.vramGb} GB` : '—'}
        />
        <StatusRow
          label={t('models.colibriRam')}
          value={plan?.ramGb != null ? `${plan.ramGb} GB` : '—'}
        />
        <div className="sm:col-span-2">
          <dt className="text-[var(--muted)]">{t('models.colibriFit')}</dt>
          <dd className="mt-1">
            <span
              className={cn(
                'inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide',
                fitTone(fit),
              )}
              data-testid="colibri-fit-badge"
            >
              {t(colibriFitLabelKey(fit))}
            </span>
          </dd>
        </div>
      </dl>

      {notes.length ? (
        <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-[var(--muted-strong)]" data-testid="colibri-plan-notes">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ) : null}

      {!runtimeMissing && colibri?.message?.trim() ? (
        <p className="mt-2 text-xs text-[var(--muted)]">{colibri.message}</p>
      ) : null}
    </div>
  )
}

function StatusRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[var(--muted)]">{label}</dt>
      <dd className="mt-0.5 text-sm text-[var(--fg)]">{value}</dd>
    </div>
  )
}

function fitTone(fit: string): string {
  switch (fit) {
    case 'fits':
      return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
    case 'tiered':
      return 'border-sky-500/40 bg-sky-500/10 text-sky-100'
    case 'streaming':
      return 'border-amber-500/40 bg-amber-500/10 text-amber-100'
    case 'too-large':
      return 'border-red-500/40 bg-red-500/10 text-red-200'
    default:
      return 'border-[var(--border)] bg-[var(--panel)] text-[var(--muted-strong)]'
  }
}
