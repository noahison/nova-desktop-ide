import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LocalEngineSwitcher } from '@/components/models/LocalEngineSwitcher'
import { ModelStoragePanel } from '@/views/models/ModelStoragePanel'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { GumCard } from '@/components/ui/GumCard'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { Tabs } from '@/components/ui/Tabs'
import { apiGet, apiPost, runApi } from '@/lib/api'
import { pickModelFile } from '@/lib/electron-bridge'
import { isColibriRuntimeMissing } from '@/lib/local-engine'
import {
  engineFormatBadgeKey,
  formatGb,
  groupColibriByTier,
  isModelActionBlocked,
  llamaModelsToCatalog,
  modelFitLabelKey,
  modelMatchesLibraryFilter,
  normalizeColibriCatalogResponse,
  sizeTierHintKey,
  sizeTierLabelKey,
  sortCatalogModels,
  type ColibriCatalogResponse,
  type ColibriSizeTier,
  type ModelLibraryFilter,
  type NormalizedCatalogModel,
} from '@/lib/model-catalog'
import { useToast } from '@/lib/toast'
import { useAppStore } from '@/stores/app-store'
import type { InferenceSnapshot } from '@/types/nova'
import { cn } from '@/lib/cn'
import {
  formatBinaryGbFromMb,
  formatDeNumber,
  isDownloadActivePhase,
  resolveModelDownloadStatus,
  smoothSpeedMb,
  withTimeout,
  type ModelDownloadStatus,
} from '@/lib/download-progress'

const CANCEL_UI_TIMEOUT_MS = 10_000

type ModelsTab = 'library' | 'engine' | 'cloud'
type BusyAction = 'download' | 'load' | 'restart' | 'gpu' | 'import' | 'byok' | 'cancel' | null

function isInstalled(model: NormalizedCatalogModel, snapshot: InferenceSnapshot | null): boolean {
  if (model.installed) return true
  return Boolean(
    snapshot?.model &&
      snapshot.model === model.id &&
      (snapshot.modelPhase === 'ready' || snapshot.status === 'ready' || snapshot.runtimePhase === 'ready'),
  )
}

function fitTone(status: NormalizedCatalogModel['fit']): string {
  switch (status) {
    case 'vram':
      return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
    case 'tiered':
      return 'border-sky-500/40 bg-sky-500/10 text-sky-100'
    case 'not-enough-disk':
    case 'not-enough-ram':
      return 'border-red-500/40 bg-red-500/10 text-red-100'
    default:
      return 'border-[var(--border)] bg-[var(--elevated)] text-[var(--muted)]'
  }
}

export function ModelsView() {
  const { t } = useTranslation()
  const { toast, toastError } = useToast()
  const {
    inference,
    refreshInference,
    setView,
    localEngine,
    setLocalEngine,
    engineSwitchBusy,
    engineSwitchError,
  } = useAppStore()
  const [tab, setTab] = useState<ModelsTab>('library')
  const [snapshot, setSnapshot] = useState<InferenceSnapshot | null>(inference)
  const [colibriCatalog, setColibriCatalog] = useState<ColibriCatalogResponse | null>(null)
  const [libraryFilter, setLibraryFilter] = useState<ModelLibraryFilter>('all')
  const [query, setQuery] = useState('')
  const [provider, setProvider] = useState<'openai' | 'anthropic' | 'openrouter' | 'custom'>('openrouter')
  const [apiKey, setApiKey] = useState('')
  const [modelId, setModelId] = useState('openrouter/free')
  const [baseURL, setBaseURL] = useState('https://openrouter.ai/api/v1')
  const [busy, setBusy] = useState<BusyAction>(null)
  const [inlineError, setInlineError] = useState<string | null>(null)
  const [modelStatuses, setModelStatuses] = useState<Record<string, ModelDownloadStatus>>({})
  const [modelErrors, setModelErrors] = useState<Record<string, string | undefined>>({})
  const [smoothedSpeed, setSmoothedSpeed] = useState<number | null>(null)
  const [cancellingTargetId, setCancellingTargetId] = useState<string | null>(null)
  const previousTargetRef = useRef<string | null>(null)
  const cancelFallbackRef = useRef<number | null>(null)

  async function reloadColibriCatalog() {
    const next = await runApi(
      () => apiGet<ColibriCatalogResponse>('/inference/models/colibri'),
      () => {
        /* soft-fail: library still shows llama models */
      },
    )
    if (next) setColibriCatalog(normalizeColibriCatalogResponse(next))
  }

  async function reload() {
    const next = await runApi(() => apiGet<InferenceSnapshot>('/inference'), (message) => {
      setInlineError(message)
      toastError(message)
    })
    if (next) {
      setSnapshot(next)
      setInlineError(null)
      await refreshInference()
    }
    await reloadColibriCatalog()
  }

  useEffect(() => {
    void reload()
    const onProgress = () => {
      void reload()
    }
    window.addEventListener('nova-demo-inference', onProgress)
    return () => window.removeEventListener('nova-demo-inference', onProgress)
  }, [])

  // Poll while a desktop download is active (no SSE). Stop once cancelled/idle.
  useEffect(() => {
    if (cancellingTargetId) return
    if (!snapshot?.download?.active) return
    const timer = window.setInterval(() => {
      void reload()
    }, 1200)
    return () => window.clearInterval(timer)
  }, [snapshot?.download?.active, cancellingTargetId])

  useEffect(() => {
    const target = snapshot?.download?.targetId ?? null
    const phase = snapshot?.download?.phase ?? snapshot?.modelPhase
    const active = Boolean(snapshot?.download?.active && target && isDownloadActivePhase(phase))

    if (cancellingTargetId) {
      // Backend confirmed terminal cancel (or download no longer active).
      if (!active || phase === 'cancelled' || !snapshot?.download?.active) {
        const doneId = cancellingTargetId
        setModelStatuses((prev) => ({ ...prev, [doneId]: 'idle' }))
        setCancellingTargetId(null)
        setSmoothedSpeed(null)
        previousTargetRef.current = null
        if (cancelFallbackRef.current) {
          window.clearTimeout(cancelFallbackRef.current)
          cancelFallbackRef.current = null
        }
      }
      return
    }

    if (active && target) {
      setModelStatuses((prev) => ({ ...prev, [target]: 'downloading' }))
      previousTargetRef.current = target
    } else if (previousTargetRef.current) {
      const doneId = previousTargetRef.current
      const installed = snapshot?.model === doneId && snapshot?.modelPhase === 'ready'
      const next: ModelDownloadStatus =
        phase === 'failed' ? 'error' : installed ? 'installed' : 'idle'
      setModelStatuses((prev) => ({ ...prev, [doneId]: next }))
      previousTargetRef.current = null
    }
    if (active) {
      const raw = snapshot?.download?.speedMBs
      if (raw != null && Number.isFinite(raw)) {
        setSmoothedSpeed((prev) => smoothSpeedMb(prev, raw))
      }
    } else {
      setSmoothedSpeed(null)
    }
  }, [
    snapshot?.download?.active,
    snapshot?.download?.targetId,
    snapshot?.download?.speedMBs,
    snapshot?.download?.phase,
    snapshot?.model,
    snapshot?.modelPhase,
    cancellingTargetId,
  ])

  useEffect(() => {
    return () => {
      if (cancelFallbackRef.current) window.clearTimeout(cancelFallbackRef.current)
    }
  }, [])

  const catalogModels = useMemo(() => {
    const llama = llamaModelsToCatalog(snapshot?.models ?? [])
    const colibri = colibriCatalog?.models ?? []
    return sortCatalogModels([...llama, ...colibri])
  }, [snapshot?.models, colibriCatalog])

  const filtered = useMemo(() => {
    const q = query.toLowerCase()
    return catalogModels.filter((model) => {
      if (!modelMatchesLibraryFilter(model, libraryFilter)) return false
      if (!q) return true
      const hay = `${model.id} ${model.name} ${model.family ?? ''} ${model.summary ?? ''}`.toLowerCase()
      return hay.includes(q)
    })
  }, [catalogModels, libraryFilter, query])

  const standardModels = filtered.filter((m) => m.engine === 'llama')
  const colibriGroups = groupColibriByTier(filtered)

  async function withBusy<T>(action: BusyAction, fn: () => Promise<T>): Promise<T | null> {
    setBusy(action)
    setInlineError(null)
    try {
      return await runApi(fn, (message) => {
        setInlineError(message)
        toastError(message)
      })
    } finally {
      setBusy(null)
    }
  }

  function confirmColibriEngineSwitch(action: 'download' | 'activate'): boolean {
    if (localEngine === 'colibri') return true
    return window.confirm(
      t(action === 'download' ? 'models.colibriSwitchConfirmDownload' : 'models.colibriSwitchConfirmActivate'),
    )
  }

  /** Select model, then start download with setup body `{ action }` only. */
  async function startDownload(id: string) {
    setModelErrors((prev) => ({ ...prev, [id]: undefined }))
    setModelStatuses((prev) => ({ ...prev, [id]: 'downloading' }))
    const result = await withBusy('download', async () => {
      await apiPost('/inference/model', { id })
      return apiPost<InferenceSnapshot>('/inference/setup', { action: 'start' })
    })
    if (result) {
      setSnapshot(result)
      await refreshInference()
      toast(t('models.downloadStarted'))
    } else {
      setModelStatuses((prev) => ({ ...prev, [id]: 'error' }))
      setModelErrors((prev) => ({ ...prev, [id]: inlineError ?? t('models.downloadFailed') }))
      await reload()
    }
  }

  async function startColibriDownload(model: NormalizedCatalogModel) {
    if (isModelActionBlocked(model)) {
      setInlineError(model.fitReason || t('models.fitNotEnoughDisk'))
      toastError(model.fitReason || t('models.fitNotEnoughDisk'))
      return
    }
    if (!confirmColibriEngineSwitch('download')) return
    setModelErrors((prev) => ({ ...prev, [model.id]: undefined }))
    setModelStatuses((prev) => ({ ...prev, [model.id]: 'downloading' }))
    const result = await withBusy('download', () =>
      apiPost<InferenceSnapshot & { engineSwitched?: boolean; message?: string }>(
        '/inference/models/colibri/download',
        { id: model.id },
      ),
    )
    if (result) {
      setSnapshot(result)
      await refreshInference()
      if (result.engineSwitched) {
        toast(result.message || t('models.colibriEngineSwitched'))
      } else {
        toast(t('models.downloadStarted'))
      }
      await reloadColibriCatalog()
    } else {
      setModelStatuses((prev) => ({ ...prev, [model.id]: 'error' }))
      setModelErrors((prev) => ({ ...prev, [model.id]: inlineError ?? t('models.downloadFailed') }))
      await reload()
    }
  }

  async function cancelDownload() {
    const target =
      snapshot?.download?.targetId ??
      previousTargetRef.current ??
      snapshot?.model ??
      null
    if (!target) return

    // Optimistic UI: leave downloading immediately, show cancelling, stop polling.
    setCancellingTargetId(target)
    setModelStatuses((prev) => ({ ...prev, [target]: 'cancelling' }))
    setSmoothedSpeed(null)
    setSnapshot((prev) =>
      prev
        ? {
            ...prev,
            download: {
              ...(prev.download ?? { percent: 0, downloadedMb: 0, totalMb: 0, speedMBs: 0 }),
              active: false,
              phase: 'cancelled',
              targetId: target,
            },
            status: 'cancelled',
            modelPhase: 'cancelled',
          }
        : prev,
    )

    if (cancelFallbackRef.current) window.clearTimeout(cancelFallbackRef.current)
    cancelFallbackRef.current = window.setTimeout(() => {
      setCancellingTargetId((current) => {
        if (current !== target) return current
        setModelStatuses((prev) => ({ ...prev, [target]: 'idle' }))
        toast(t('models.cancelTimeout'))
        return null
      })
      setBusy(null)
      previousTargetRef.current = null
      cancelFallbackRef.current = null
    }, CANCEL_UI_TIMEOUT_MS)

    const result = await withBusy('cancel', () =>
      withTimeout(
        apiPost<InferenceSnapshot>('/inference/setup', { action: 'cancel' }),
        CANCEL_UI_TIMEOUT_MS,
      ),
    )

    if (result) {
      setSnapshot(result)
      await refreshInference()
      setModelStatuses((prev) => ({ ...prev, [target]: 'idle' }))
      setCancellingTargetId(null)
      previousTargetRef.current = null
      if (cancelFallbackRef.current) {
        window.clearTimeout(cancelFallbackRef.current)
        cancelFallbackRef.current = null
      }
      await reloadColibriCatalog()
    } else {
      // Timeout or API error: keep optimistic idle; orphan cleanup runs on next backend start.
      setModelStatuses((prev) => ({ ...prev, [target]: 'idle' }))
      setCancellingTargetId(null)
      previousTargetRef.current = null
      if (cancelFallbackRef.current) {
        window.clearTimeout(cancelFallbackRef.current)
        cancelFallbackRef.current = null
      }
      await reload().catch(() => undefined)
    }
  }

  async function loadModel(id: string) {
    const result = await withBusy('load', () => apiPost<InferenceSnapshot>('/inference/model', { id }))
    if (result) {
      setSnapshot(result)
      await refreshInference()
      toast(t('models.loaded'))
    }
  }

  async function activateColibriModel(model: NormalizedCatalogModel) {
    if (isModelActionBlocked(model)) {
      setInlineError(model.fitReason || t('models.fitNotEnoughDisk'))
      toastError(model.fitReason || t('models.fitNotEnoughDisk'))
      return
    }
    if (!confirmColibriEngineSwitch('activate')) return
    const result = await withBusy('load', () =>
      apiPost<InferenceSnapshot & { engineSwitched?: boolean; message?: string }>(
        '/inference/models/colibri/activate',
        { id: model.id },
      ),
    )
    if (result) {
      setSnapshot(result)
      await refreshInference()
      toast(result.message || (result.engineSwitched ? t('models.colibriEngineSwitched') : t('models.loaded')))
      await reloadColibriCatalog()
    }
  }

  async function restartEngine() {
    const result = await withBusy('restart', async () => {
      // No dedicated restart route — re-enter local mode (starts download if needed).
      return apiPost<InferenceSnapshot>('/inference/mode', { mode: 'local' })
    })
    if (result) {
      setSnapshot(result)
      await refreshInference()
      toast(t('models.restarted'))
    }
  }

  async function setGpu(preference: 'auto' | 'gpu' | 'off') {
    const result = await withBusy('gpu', () =>
      apiPost<InferenceSnapshot>('/inference/gpu', { preference }),
    )
    if (result) {
      setSnapshot(result)
      await refreshInference()
    }
  }

  async function importGguf() {
    const path = await pickModelFile()
    if (!path) return
    const result = await withBusy('import', () =>
      apiPost<InferenceSnapshot>('/inference/models/import', { path }),
    )
    if (result) {
      setSnapshot(result)
      await refreshInference()
      toast(t('models.imported'))
    }
  }

  async function saveByok() {
    const result = await withBusy('byok', async () => {
      await apiPost('/inference/byok', {
        provider,
        apiKey: apiKey || undefined,
        model: modelId,
        baseURL,
      })
      return apiPost<InferenceSnapshot>('/inference/mode', { mode: 'byok' })
    })
    if (result) {
      setSnapshot(result)
      await refreshInference()
      toast('BYOK')
    }
  }

  const downloadState = snapshot?.download
  const showProgressBar = Boolean(
    (downloadState?.active && isDownloadActivePhase(downloadState.phase ?? snapshot?.modelPhase)) ||
      cancellingTargetId,
  )
  const activeGpu = snapshot?.gpuPreference ?? 'auto'
  const selectedLabel = snapshot?.modelLabel || snapshot?.model || '—'
  const filterItems: { id: ModelLibraryFilter; label: string }[] = [
    { id: 'all', label: t('models.filterAll') },
    { id: 'standard', label: t('models.filterStandard') },
    { id: 'pro', label: t('models.filterPro') },
  ]

  function renderModelCard(model: NormalizedCatalogModel) {
    const installed = isInstalled(model, snapshot)
    const isActive = snapshot?.model === model.id
    const status: ModelDownloadStatus = resolveModelDownloadStatus({
      installed,
      modelId: model.id,
      activeTargetId:
        downloadState?.active && isDownloadActivePhase(downloadState.phase ?? snapshot?.modelPhase)
          ? downloadState?.targetId
          : null,
      cancellingTargetId,
      previous: modelStatuses[model.id],
    })
    const blocked = isModelActionBlocked(model)
    const tierKey = sizeTierLabelKey(model.sizeTier)
    const isColibri = model.engine === 'colibri'
    const errorText = modelErrors[model.id]

    return (
      <GumCard
        key={model.id}
        as="div"
        className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4"
        data-testid={`model-card-${model.id}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="font-medium">{model.name}</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <span
                className="rounded border border-[var(--border)] bg-[var(--elevated)] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[var(--muted)]"
                data-testid="model-engine-badge"
              >
                {t(engineFormatBadgeKey(model))}
              </span>
              {tierKey ? (
                <span className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[var(--muted)]">
                  {t(tierKey)}
                </span>
              ) : null}
            </div>
            <div className="mt-2 text-xs text-[var(--muted)]">
              {isColibri ? (
                <>
                  {t('models.downloadSize')}: {formatGb(model.downloadGb)} GB
                  {model.vramHintGb != null ? ` · VRAM ~${formatGb(model.vramHintGb)} GB` : ''}
                  {model.ramMinGb != null ? ` · RAM ≥${formatGb(model.ramMinGb)} GB` : ''}
                  {model.diskFreeGb != null
                    ? ` · ${t('models.diskFree')}: ${formatGb(model.diskFreeGb)} GB`
                    : ''}
                </>
              ) : (
                <>
                  {model.quant ?? '—'} · {formatGb(model.downloadGb)} GB · VRAM{' '}
                  {formatGb(model.vramHintGb)} GB
                </>
              )}
            </div>
            <div className="mt-1 text-[10px] uppercase tracking-wide text-[var(--muted)]">
              {installed
                ? isActive
                  ? t('models.statusActive')
                  : `✓ ${t('models.statusInstalled')}`
                : status === 'cancelling'
                  ? t('models.cancelling')
                : status === 'downloading'
                  ? t('models.statusDownloading')
                  : status === 'error'
                    ? t('models.statusError')
                  : t('models.statusAvailable')}
            </div>
          </div>
          {!isColibri ? (
            <span
              className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${
                model.compatibility === 'green'
                  ? 'bg-emerald-400'
                  : model.compatibility === 'red'
                    ? 'bg-red-400'
                    : 'bg-amber-300'
              }`}
            />
          ) : null}
        </div>

        {isColibri ? (
          <div className="mt-3 space-y-2">
            <div
              className={cn(
                'rounded-md border px-2.5 py-2 text-xs',
                fitTone(model.fit),
              )}
              data-testid="model-fit-status"
            >
              <div className="font-medium">{t(modelFitLabelKey(model.fit))}</div>
              {model.fitReason ? (
                <div className="mt-0.5 opacity-90">{model.fitReason}</div>
              ) : null}
            </div>
            {model.ultraWarning || model.sizeTier === 'ultra' ? (
              <div
                className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-100"
                data-testid="model-ultra-warning"
              >
                {model.ultraWarning || t('models.tierUltraHint')}
              </div>
            ) : null}
            {model.estimatedTokPerSec != null ? (
              <div className="text-[11px] text-[var(--muted)]">
                {t('models.colibriTokPerSec')}: {formatGb(model.estimatedTokPerSec, 1)}{' '}
                {t('models.colibriTokUnit')}
              </div>
            ) : null}
          </div>
        ) : null}

        {!isColibri && (model.suitability?.length ?? 0) > 0 ? (
          <div className="mt-3 flex flex-wrap gap-2 text-[10px] uppercase tracking-wide text-[var(--muted)]">
            {model.suitability.map((tag) => (
              <span key={tag} className="rounded border border-[var(--border)] px-1.5 py-0.5">
                {tag}
              </span>
            ))}
          </div>
        ) : null}

        <div className="mt-4 flex flex-col gap-2">
          {status === 'error' && errorText ? (
            <p className="text-xs text-red-200" role="status">
              {errorText}
            </p>
          ) : null}
          {blocked ? (
            <p className="text-xs text-red-200" role="status">
              {t('models.actionBlockedDisk')}
            </p>
          ) : null}
          <div className="flex gap-2">
            {installed ? (
              <Button
                variant="primary"
                loading={busy === 'load'}
                disabled={(Boolean(busy) && busy !== 'load') || blocked}
                onClick={() =>
                  void (isColibri ? activateColibriModel(model) : loadModel(model.id))
                }
              >
                {isActive ? t('models.activate') : t('models.load')}
              </Button>
            ) : (
              <Button
                loading={false}
                disabled={
                  Boolean(busy) ||
                  status === 'cancelling' ||
                  (Boolean(downloadState?.active) && status !== 'downloading') ||
                  blocked ||
                  status === 'downloading'
                }
                title={blocked ? model.fitReason || t('models.fitNotEnoughDisk') : undefined}
                onClick={() =>
                  void (isColibri ? startColibriDownload(model) : startDownload(model.id))
                }
              >
                {status === 'cancelling'
                  ? (
                    <span className="inline-flex items-center gap-2">
                      <span className="inline-block h-3 w-3 animate-spin rounded-full border border-current border-t-transparent motion-reduce:animate-none" />
                      {t('models.cancelling')}
                    </span>
                  )
                  : status === 'downloading'
                  ? (
                    <span className="inline-flex items-center gap-2">
                      <span className="inline-block h-3 w-3 animate-spin rounded-full border border-current border-t-transparent motion-reduce:animate-none" />
                      {t('models.downloadingProgress', { percent: downloadState?.percent ?? 0 })}
                    </span>
                  )
                  : status === 'error'
                    ? (
                      <span className="inline-flex items-center gap-2">
                        <span aria-hidden>↻</span>
                        {t('models.retryDownload')}
                      </span>
                    )
                    : (
                      <span className="inline-flex items-center gap-2">
                        <span aria-hidden>↓</span>
                        {t('models.download')}
                      </span>
                    )}
              </Button>
            )}
          </div>
        </div>
      </GumCard>
    )
  }

  function renderTierSection(tier: ColibriSizeTier, models: NormalizedCatalogModel[]) {
    const labelKey = sizeTierLabelKey(tier)
    const hintKey = sizeTierHintKey(tier)
    if (!labelKey || models.length === 0) return null
    return (
      <section key={tier} className="space-y-3" data-testid={`moe-tier-${tier}`}>
        <div>
          <h2 className="text-sm font-semibold text-[var(--fg)]">{t(labelKey)}</h2>
          {hintKey ? <p className="mt-0.5 text-xs text-[var(--muted)]">{t(hintKey)}</p> : null}
        </div>
        <div className="grid gap-3 md:grid-cols-2">{models.map(renderModelCard)}</div>
      </section>
    )
  }

  return (
    <div className="flex h-full flex-col fade-in">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
        <div>
          <h1 className="text-sm font-semibold">{t('models.library')}</h1>
          <p className="text-xs text-[var(--muted)]">
            {snapshot?.status ?? 'stopped'}
            {snapshot?.port ? ` · :${snapshot.port}` : ''}
            {snapshot?.hardware ? ` · ${snapshot.hardware}` : ''}
          </p>
        </div>
        <Button loading={busy === 'import'} onClick={() => void importGguf()}>
          {t('models.importFile')}
        </Button>
      </div>

      {inlineError ? (
        <div className="border-b border-red-500/30 bg-red-950/40 px-4 py-2 text-sm text-red-100" role="alert">
          {inlineError}
        </div>
      ) : null}

      <Tabs
        value={tab}
        onChange={setTab}
        className="px-4"
        items={[
          { id: 'library', label: t('models.library') },
          { id: 'engine', label: 'Engine' },
          { id: 'cloud', label: t('models.cloud') },
        ]}
      />

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {tab === 'library' ? (
          <div className="mx-auto flex max-w-5xl flex-col gap-4">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <div className="mb-3 text-sm font-medium text-[var(--fg)]">{t('models.enginePicker')}</div>
              <LocalEngineSwitcher
                value={localEngine}
                busy={engineSwitchBusy}
                error={engineSwitchError}
                colibri={snapshot?.colibri ?? inference?.colibri}
                hardware={snapshot?.hardware ?? inference?.hardware}
                onChange={(engine) => {
                  void setLocalEngine(engine).then(() => void reload())
                }}
              />
            </div>

            <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('models.libraryFilters')}>
              {filterItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={libraryFilter === item.id}
                  data-testid={`library-filter-${item.id}`}
                  className={cn(
                    'cursor-pointer rounded-md border px-3 py-1.5 text-xs transition-[transform,border-color,background-color,color] duration-150',
                    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]',
                    'motion-reduce:transition-none',
                    libraryFilter === item.id
                      ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--fg)]'
                      : 'border-[var(--border)] bg-[var(--elevated)] text-[var(--muted)] hover:border-[var(--fg)]/30 hover:text-[var(--fg)]',
                  )}
                  onClick={() => setLibraryFilter(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {colibriCatalog?.source === 'static-fallback' ? (
              <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                {t('models.catalogFallback')}
                {colibriCatalog.message ? ` — ${colibriCatalog.message}` : ''}
              </div>
            ) : null}

            <ModelStoragePanel />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('models.search')}
              className="rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
            />
            {showProgressBar ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
                {(() => {
                  const targetId = cancellingTargetId ?? downloadState?.targetId
                  const activeModel = catalogModels.find((item) => item.id === targetId)
                  const label = activeModel?.name ?? targetId ?? t('models.download')
                  const percent = Math.max(0, Math.min(100, Math.round(downloadState?.percent ?? 0)))
                  const downloadedGb = formatBinaryGbFromMb(downloadState?.downloadedMb)
                  const totalGb = formatBinaryGbFromMb(downloadState?.totalMb)
                  const speed = smoothedSpeed ?? downloadState?.speedMBs ?? 0
                  const isCancelling = Boolean(cancellingTargetId) || busy === 'cancel'
                  return (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-sm font-medium">{label}</div>
                        <Button
                          loading={isCancelling}
                          disabled={isCancelling}
                          onClick={() => void cancelDownload()}
                        >
                          {isCancelling ? t('models.cancelling') : t('models.cancel')}
                        </Button>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-[var(--elevated)]">
                        <div
                          className="h-full bg-[var(--accent)] transition-all motion-reduce:transition-none"
                          style={{ width: `${percent}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
                        <span>
                          {isCancelling
                            ? t('models.cancelling')
                            : t('models.downloadingProgress', { percent })}
                        </span>
                        <span>{downloadedGb} GB / {totalGb} GB</span>
                        <span>{isCancelling ? '—' : `${formatDeNumber(speed, 1)} MB/s`}</span>
                      </div>
                    </div>
                  )
                })()}
              </div>
            ) : downloadState?.error ? (
              <div className="rounded-lg border border-red-500/30 bg-red-950/30 px-4 py-3 text-sm text-red-100">
                {downloadState.error}
              </div>
            ) : null}

            {filtered.length === 0 ? (
              <EmptyState title={t('empty.noModel')} actionLabel={t('empty.noModelCta')} onAction={() => setView('models')} />
            ) : (
              <div className="space-y-8">
                {standardModels.length > 0 && (libraryFilter === 'all' || libraryFilter === 'standard') ? (
                  <section className="space-y-3" data-testid="moe-tier-standard">
                    <div>
                      <h2 className="text-sm font-semibold text-[var(--fg)]">{t('models.sectionStandard')}</h2>
                      <p className="mt-0.5 text-xs text-[var(--muted)]">{t('models.sectionStandardHint')}</p>
                    </div>
                    <div className="grid gap-3 md:grid-cols-2">
                      {standardModels.map(renderModelCard)}
                    </div>
                  </section>
                ) : null}
                {(libraryFilter === 'all' || libraryFilter === 'pro') &&
                  colibriGroups.map((group) => renderTierSection(group.tier, group.models))}
              </div>
            )}
          </div>
        ) : null}

        {tab === 'engine' ? (
          <div className="mx-auto max-w-xl space-y-4">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <div className="mb-3 text-sm font-medium text-[var(--fg)]">{t('models.enginePicker')}</div>
              <LocalEngineSwitcher
                value={localEngine}
                busy={engineSwitchBusy}
                error={engineSwitchError}
                colibri={snapshot?.colibri ?? inference?.colibri}
                hardware={snapshot?.hardware ?? inference?.hardware}
                onChange={(engine) => {
                  void setLocalEngine(engine).then(() => void reload())
                }}
              />
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <div className="text-sm">Status: {snapshot?.status ?? 'stopped'}</div>
              <div className="mt-1 text-xs text-[var(--muted)]">
                Mode: {snapshot?.mode ?? 'local'} · Engine: {snapshot?.localEngine ?? localEngine} · Model:{' '}
                {selectedLabel}
                {snapshot?.runtimePhase ? ` · Runtime: ${snapshot.runtimePhase}` : ''}
              </div>
              {snapshot?.engineMissing ? (
                <div className="mt-2 text-xs text-red-300">{snapshot.engineMessage || t('models.engineMissing')}</div>
              ) : null}
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  loading={busy === 'load'}
                  disabled={
                    !snapshot?.model ||
                    Boolean(busy && busy !== 'load') ||
                    (localEngine === 'colibri' && isColibriRuntimeMissing(snapshot?.colibri ?? inference?.colibri))
                  }
                  onClick={() => snapshot?.model && void loadModel(String(snapshot.model))}
                >
                  {t('models.load')}
                </Button>
                <Button
                  loading={busy === 'restart'}
                  disabled={
                    (Boolean(busy) && busy !== 'restart') ||
                    (localEngine === 'colibri' && isColibriRuntimeMissing(snapshot?.colibri ?? inference?.colibri))
                  }
                  onClick={() => void restartEngine()}
                >
                  {t('models.restart')}
                </Button>
              </div>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <div className="mb-2 inline-flex items-center gap-2 text-sm">
                {t('models.gpu')}
                <InfoPopover label={t('models.gpu')}>{t('info.gpu')}</InfoPopover>
              </div>
              <div className="flex gap-2">
                {(['auto', 'gpu', 'off'] as const).map((preference) => (
                  <Button
                    key={preference}
                    variant={activeGpu === preference ? 'primary' : 'subtle'}
                    loading={busy === 'gpu' && activeGpu !== preference}
                    disabled={Boolean(busy) && busy !== 'gpu'}
                    aria-pressed={activeGpu === preference}
                    onClick={() => void setGpu(preference)}
                  >
                    {preference}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {tab === 'cloud' ? (
          <div className="mx-auto max-w-xl space-y-3 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
            <select
              value={provider}
              onChange={(event) => setProvider(event.target.value as typeof provider)}
              className="w-full cursor-pointer rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
            >
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
              <option value="openrouter">OpenRouter</option>
              <option value="custom">Custom OpenAI-compatible</option>
            </select>
            <input
              value={baseURL}
              onChange={(event) => setBaseURL(event.target.value)}
              placeholder="Base URL"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
            />
            <input
              value={modelId}
              onChange={(event) => setModelId(event.target.value)}
              placeholder="Model ID"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
            />
            <input
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder="API Key"
              className="w-full rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
            />
            <Button variant="primary" loading={busy === 'byok'} onClick={() => void saveByok()}>
              Save
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
