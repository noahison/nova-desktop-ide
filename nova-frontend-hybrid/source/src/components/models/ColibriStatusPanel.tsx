import { useTranslation } from 'react-i18next'
import {
  colibriFitLabelKey,
  colibriTierModeLabelKey,
  formatGb,
  isColibriRuntimeMissing,
} from '@/lib/local-engine'
import type { ColibriInfo } from '@/types/nova'
import { cn } from '@/lib/cn'

type Props = {
  colibri?: ColibriInfo | null
  /** Optional inference.hardware string fallback when plan.hardware is absent. */
  hardware?: string | null
}

export function ColibriStatusPanel({ colibri, hardware }: Props) {
  const { t } = useTranslation()
  const runtimeMissing = isColibriRuntimeMissing(colibri)
  const plan = colibri?.plan
  const fit = plan?.fit ?? 'unknown'
  const tier = plan?.tierMode ?? null
  const hw = plan?.hardware
  const missingParts = colibri?.runtimeMissing ?? []
  const notes = plan?.notes ?? []

  const cpuLabel = hw?.cpu?.trim() || null
  const gpuLabel = hw?.gpu?.trim() || plan?.gpu?.trim() || null
  const backendLabel = hw?.gpuBackend?.trim() || null
  const ramTotal = formatGb(hw?.ramGb ?? plan?.ramGb)
  const ramFree = formatGb(hw?.ramFreeGb, 1)
  const vram = formatGb(hw?.vramGb ?? plan?.vramGb)
  const diskFree = formatGb(hw?.diskFreeGb, 1)
  const tokPerSec =
    plan?.estimatedTokPerSec != null && Number.isFinite(plan.estimatedTokPerSec)
      ? `${Math.round(plan.estimatedTokPerSec)}`
      : null

  const hardwareSummary =
    [cpuLabel, gpuLabel, backendLabel ? `Backend: ${backendLabel}` : null].filter(Boolean).join(' · ') ||
    hardware?.trim() ||
    null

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
        <StatusRow
          label={t('models.colibriTierMode')}
          value={t(colibriTierModeLabelKey(tier))}
          testId="colibri-tier-mode"
        />
        <StatusRow
          label={t('models.colibriMode')}
          value={plan?.mode?.trim() || t('models.colibriModeUnknown')}
        />

        <div className="sm:col-span-2" data-testid="colibri-hardware-summary">
          <dt className="text-[var(--muted)]">{t('models.colibriHardwareSummary')}</dt>
          <dd className="mt-0.5 text-sm text-[var(--fg)]">{hardwareSummary || '—'}</dd>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--muted-strong)]">
            {cpuLabel ? <span>{t('models.colibriCpu')}: {cpuLabel}</span> : null}
            {gpuLabel ? <span>{t('models.colibriGpuName')}: {gpuLabel}</span> : null}
            {backendLabel ? <span>{t('models.colibriGpuBackend')}: {backendLabel}</span> : null}
          </div>
        </div>

        <StatusRow
          label={t('models.colibriRam')}
          value={
            ramTotal && ramFree
              ? `${ramFree} ${t('models.colibriFree')} / ${ramTotal}`
              : ramTotal || ramFree || '—'
          }
        />
        <StatusRow label={t('models.colibriVram')} value={vram || '—'} />
        <StatusRow label={t('models.colibriDiskFree')} value={diskFree || '—'} />
        <StatusRow
          label={t('models.colibriTokPerSec')}
          value={tokPerSec ? `${tokPerSec} ${t('models.colibriTokUnit')}` : '—'}
          testId="colibri-tok-per-sec"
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
        <ul
          className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-[var(--muted-strong)]"
          data-testid="colibri-plan-notes"
        >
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

function StatusRow({
  label,
  value,
  testId,
}: {
  label: string
  value: string
  testId?: string
}) {
  return (
    <div data-testid={testId}>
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
