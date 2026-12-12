import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { apiPost, runApi } from '@/lib/api'
import { formatGib, starterModelTier } from '@/lib/first-run'
import { useToast } from '@/lib/toast'
import { useAppStore } from '@/stores/app-store'
import type { InferenceModel, InferenceSnapshot } from '@/types/nova'

const STARTER_KEYS = ['chat.starterLocal', 'chat.starterCode', 'chat.starterExplain'] as const

function reasonKey(reason: string | null | undefined): string | null {
  if (!reason || reason === 'selected') return null
  if (
    reason === 'insufficient_disk' ||
    reason === 'insufficient_ram' ||
    reason === 'missing_avx2' ||
    reason === 'no_tool_model'
  ) {
    return `firstRun.reason.${reason}`
  }
  return null
}

export function FirstRunView() {
  const { t } = useTranslation()
  const { toastError } = useToast()
  const { inference, refreshInference, setView, setDraftChatPrompt, setPendingAutoSend, setPendingChatId } = useAppStore()
  const [busy, setBusy] = useState<'download' | 'cancel' | 'later' | null>(null)

  const snapshot = inference
  const phase = snapshot?.modelPhase ?? snapshot?.download?.phase ?? null
  const downloading = Boolean(snapshot?.download?.active) || phase === 'downloading' || phase === 'verifying'
  const ready = phase === 'ready'
  const failed = phase === 'failed' || phase === 'cancelled' || Boolean(snapshot?.download?.error)
  const paused = phase === 'paused'

  useEffect(() => {
    void refreshInference()
  }, [refreshInference])

  useEffect(() => {
    if (!downloading) return
    const timer = window.setInterval(() => {
      void refreshInference()
    }, 1200)
    return () => window.clearInterval(timer)
  }, [downloading, refreshInference])

  const models = (snapshot?.models ?? []) as InferenceModel[]
  const recommended = models.find((model) => model.recommended) ?? null
  const profile = snapshot?.hardwareProfile
  const health = snapshot?.runtimeHealth
  const bytes = recommended?.bytes ?? (recommended?.sizeGb ? recommended.sizeGb * 1024 ** 3 : 0)
  const tier = starterModelTier(bytes)
  const blockReason = reasonKey(snapshot?.selectionReason)
  const canDownload = Boolean(recommended && recommended.fits !== false && !snapshot?.engineMissing)

  async function apply(action: 'download' | 'cancel' | 'later', run: () => Promise<InferenceSnapshot>) {
    setBusy(action)
    const next = await runApi(run, toastError)
    setBusy(null)
    if (next) await refreshInference()
  }

  function openStarter(text: string) {
    setDraftChatPrompt(text)
    setPendingAutoSend(true)
    setPendingChatId(null)
    setView('chat')
  }

  return (
    <div className="h-full overflow-auto p-5 sm:p-8 fade-in" data-testid="first-run">
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        <div>
          <h1 className="text-heading">{ready ? t('firstRun.readyTitle') : t('firstRun.title')}</h1>
          <p className="text-body mt-2">{ready ? t('firstRun.readyBody') : t('firstRun.body')}</p>
        </div>

        <section className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4" data-testid="first-run-hardware">
          <h2 className="text-sm font-semibold">{t('firstRun.hardware')}</h2>
          <p className="mt-1 text-xs text-[var(--muted)]">{t('firstRun.engineVulkan')}</p>
          <dl className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-[11px] uppercase tracking-wide text-[var(--muted)]">{t('firstRun.gpu')}</dt>
              <dd className="text-sm">{profile?.gpuName || t('firstRun.gpuUnknown')}</dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-wide text-[var(--muted)]">{t('firstRun.vram')}</dt>
              <dd className="text-sm">{profile?.vramBytes ? formatGib(profile.vramBytes) : t('firstRun.vramUnknown')}</dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-wide text-[var(--muted)]">{t('firstRun.ram')}</dt>
              <dd className="text-sm">{formatGib(profile?.ramBytes)}</dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-wide text-[var(--muted)]">{t('firstRun.disk')}</dt>
              <dd className="text-sm">{formatGib(profile?.freeDiskBytes)}</dd>
            </div>
          </dl>
        </section>

        {health ? (
          <section className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4" data-testid="first-run-health">
            <h2 className="text-sm font-semibold">{t('firstRun.health')}</h2>
            <ul className="mt-2 space-y-1 text-sm">
              <li>{health.binaryOk ? t('firstRun.binaryOk') : t('firstRun.binaryBad')}</li>
              <li>{health.portFree ? t('firstRun.portOk') : t('firstRun.portBad')}</li>
              <li>{health.fragmentsOk ? t('firstRun.fragmentsOk') : t('firstRun.fragmentsBad')}</li>
            </ul>
            {health.binaryDetail ? <p className="mt-2 text-xs text-red-200">{health.binaryDetail}</p> : null}
            {health.portDetail ? <p className="mt-1 text-xs text-red-200">{health.portDetail}</p> : null}
            {health.fragments.length > 0 ? (
              <p className="mt-1 text-xs text-red-200">{health.fragments.join(', ')}</p>
            ) : null}
            {health.resumable.length > 0 ? (
              <p className="mt-1 text-xs text-[var(--muted)]">{t('firstRun.resumable')}</p>
            ) : null}
          </section>
        ) : null}

        <section className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4" data-testid="first-run-model">
          <h2 className="text-sm font-semibold">{t('firstRun.recommend')}</h2>
          {recommended ? (
            <div className="mt-2">
              <div className="text-base font-medium">{recommended.name ?? recommended.id}</div>
              <p className="mt-1 text-sm text-[var(--muted-strong)]">
                {t('firstRun.size', { size: recommended.sizeGb ? `${recommended.sizeGb} GB` : formatGib(bytes) })}
                {' · '}
                {tier === 'fast' ? t('firstRun.tierFast') : t('firstRun.tierBalanced')}
              </p>
            </div>
          ) : (
            <p className="mt-2 text-sm text-[var(--muted-strong)]">{t('firstRun.noModel')}</p>
          )}
          {blockReason ? <p className="mt-2 text-sm text-amber-100">{t(blockReason)}</p> : null}
          {snapshot?.engineMessage ? <p className="mt-2 text-sm text-red-200">{snapshot.engineMessage}</p> : null}
          {snapshot?.download?.error ? <p className="mt-2 text-sm text-red-200">{snapshot.download.error}</p> : null}

          {downloading ? (
            <div className="mt-4" data-testid="first-run-progress">
              <div className="mb-2 flex items-center justify-between text-sm">
                <span>
                  {phase === 'verifying' ? t('firstRun.verifying') : t('firstRun.progress', { percent: snapshot?.download?.percent ?? 0 })}
                </span>
                <Button loading={busy === 'cancel'} onClick={() => void apply('cancel', () => apiPost<InferenceSnapshot>('/inference/setup', { action: 'cancel' }))}>
                  {t('firstRun.cancel')}
                </Button>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-[var(--elevated)]">
                <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${snapshot?.download?.percent ?? 0}%` }} />
              </div>
              <p className="mt-2 text-xs text-[var(--muted)]">
                {snapshot?.download?.downloadedMb ?? 0} / {snapshot?.download?.totalMb ?? 0} MB
                {snapshot?.download?.speedMBs ? ` · ${snapshot.download.speedMBs} MB/s` : ''}
              </p>
            </div>
          ) : null}

          {ready ? (
            <div className="mt-4 flex flex-col gap-3" data-testid="first-run-starters">
              <div className="flex flex-wrap gap-2">
                {STARTER_KEYS.map((key) => (
                  <Button key={key} variant="secondary" onClick={() => openStarter(t(key))}>
                    {t(key)}
                  </Button>
                ))}
              </div>
              <Button variant="primary" onClick={() => setView('chat')} data-testid="first-run-open-chat">
                {t('firstRun.openChat')}
              </Button>
            </div>
          ) : !downloading ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                variant="primary"
                loading={busy === 'download'}
                disabled={!canDownload || Boolean(busy)}
                data-testid="first-run-download"
                onClick={() =>
                  void apply('download', async () => {
                    if (snapshot?.setup && (snapshot.setup as { choice?: string }).choice === 'accepted') {
                      return apiPost<InferenceSnapshot>('/inference/setup', { action: 'start' })
                    }
                    return apiPost<InferenceSnapshot>('/inference/setup-choice', { choice: 'install' })
                  })
                }
              >
                {failed || paused ? t('firstRun.retry') : t('firstRun.download')}
              </Button>
              <Button
                loading={busy === 'later'}
                disabled={Boolean(busy)}
                onClick={() => void apply('later', () => apiPost<InferenceSnapshot>('/inference/setup-choice', { choice: 'later' }))}
              >
                {t('firstRun.later')}
              </Button>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  )
}
