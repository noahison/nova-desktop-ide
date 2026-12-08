import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LocalEngineSwitcher } from '@/components/models/LocalEngineSwitcher'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { GumCard } from '@/components/ui/GumCard'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { Tabs } from '@/components/ui/Tabs'
import { apiGet, apiPost, runApi } from '@/lib/api'
import { pickModelFile } from '@/lib/electron-bridge'
import { isColibriRuntimeMissing } from '@/lib/local-engine'
import { useToast } from '@/lib/toast'
import { useAppStore } from '@/stores/app-store'
import type { InferenceModel, InferenceSnapshot } from '@/types/nova'

type ModelsTab = 'library' | 'engine' | 'cloud'
type BusyAction = 'download' | 'load' | 'restart' | 'gpu' | 'import' | 'byok' | 'cancel' | null

function isInstalled(model: InferenceModel, snapshot: InferenceSnapshot | null): boolean {
  if (model.installed) return true
  return Boolean(
    snapshot?.model &&
      snapshot.model === model.id &&
      (snapshot.modelPhase === 'ready' || snapshot.status === 'ready' || snapshot.runtimePhase === 'ready'),
  )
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
  const [query, setQuery] = useState('')
  const [provider, setProvider] = useState<'openai' | 'anthropic' | 'openrouter' | 'custom'>('openrouter')
  const [apiKey, setApiKey] = useState('')
  const [modelId, setModelId] = useState('openrouter/free')
  const [baseURL, setBaseURL] = useState('https://openrouter.ai/api/v1')
  const [busy, setBusy] = useState<BusyAction>(null)
  const [inlineError, setInlineError] = useState<string | null>(null)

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
  }

  useEffect(() => {
    void reload()
    const onProgress = () => {
      void reload()
    }
    window.addEventListener('nova-demo-inference', onProgress)
    return () => window.removeEventListener('nova-demo-inference', onProgress)
  }, [])

  // Poll while a desktop download is active (no SSE).
  useEffect(() => {
    if (!snapshot?.download?.active) return
    const timer = window.setInterval(() => {
      void reload()
    }, 1200)
    return () => window.clearInterval(timer)
  }, [snapshot?.download?.active])

  const models = (snapshot?.models ?? []) as InferenceModel[]
  const filtered = models.filter((model) => {
    const hay = `${model.id} ${model.name ?? ''}`.toLowerCase()
    return hay.includes(query.toLowerCase())
  })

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

  /** Select model, then start download with setup body `{ action }` only. */
  async function startDownload(id: string) {
    const result = await withBusy('download', async () => {
      await apiPost('/inference/model', { id })
      return apiPost<InferenceSnapshot>('/inference/setup', { action: 'start' })
    })
    if (result) {
      setSnapshot(result)
      await refreshInference()
      toast(t('models.downloadStarted'))
    } else {
      await reload()
    }
  }

  async function cancelDownload() {
    const result = await withBusy('cancel', () =>
      apiPost<InferenceSnapshot>('/inference/setup', { action: 'cancel' }),
    )
    if (result) {
      setSnapshot(result)
      await refreshInference()
    } else {
      await reload()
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
  const activeGpu = snapshot?.gpuPreference ?? 'auto'
  const selectedLabel = snapshot?.modelLabel || snapshot?.model || '—'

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
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('models.search')}
              className="rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
            />
            {downloadState?.active ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
                <div className="mb-2 flex items-center justify-between text-sm">
                  <span>
                    Download {downloadState.percent ?? 0}%
                    {downloadState.targetId ? ` · ${downloadState.targetId}` : ''}
                  </span>
                  <Button loading={busy === 'cancel'} onClick={() => void cancelDownload()}>
                    {t('models.cancel')}
                  </Button>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--elevated)]">
                  <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${downloadState.percent ?? 0}%` }} />
                </div>
                <div className="mt-2 text-xs text-[var(--muted)]">
                  {downloadState.downloadedMb ?? 0} / {downloadState.totalMb ?? 0} MB · {downloadState.speedMBs ?? 0} MB/s
                </div>
              </div>
            ) : downloadState?.error ? (
              <div className="rounded-lg border border-red-500/30 bg-red-950/30 px-4 py-3 text-sm text-red-100">
                {downloadState.error}
              </div>
            ) : null}
            {filtered.length === 0 ? (
              <EmptyState title={t('empty.noModel')} actionLabel={t('empty.noModelCta')} onAction={() => setView('models')} />
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {filtered.map((model) => {
                  const installed = isInstalled(model, snapshot)
                  const isActive = snapshot?.model === model.id
                  const downloadingThis =
                    Boolean(downloadState?.active) &&
                    (downloadState?.targetId === model.id || (isActive && !installed))
                  return (
                    <GumCard
                      key={model.id}
                      as="div"
                      className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-medium">{model.name ?? model.id}</div>
                          <div className="mt-1 text-xs text-[var(--muted)]">
                            {model.quant ?? '—'} · {model.sizeGb ?? '—'} GB · VRAM {model.vramGb ?? '—'} GB
                          </div>
                          <div className="mt-1 text-[10px] uppercase tracking-wide text-[var(--muted)]">
                            {installed
                              ? isActive
                                ? t('models.statusActive')
                                : t('models.statusInstalled')
                              : downloadingThis
                                ? t('models.statusDownloading')
                                : t('models.statusAvailable')}
                          </div>
                        </div>
                        <span
                          className={`mt-1 h-2.5 w-2.5 rounded-full ${
                            model.compatibility === 'green'
                              ? 'bg-emerald-400'
                              : model.compatibility === 'red'
                                ? 'bg-red-400'
                                : 'bg-amber-300'
                          }`}
                        />
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2 text-[10px] uppercase tracking-wide text-[var(--muted)]">
                        {(model.suitability ?? []).map((tag) => (
                          <span key={tag} className="rounded border border-[var(--border)] px-1.5 py-0.5">
                            {tag}
                          </span>
                        ))}
                      </div>
                      <div className="mt-4 flex gap-2">
                        {installed ? (
                          <Button
                            variant="primary"
                            loading={busy === 'load'}
                            disabled={Boolean(busy) && busy !== 'load'}
                            onClick={() => void loadModel(model.id)}
                          >
                            {isActive ? t('models.activate') : t('models.load')}
                          </Button>
                        ) : (
                          <Button
                            loading={busy === 'download' && !installed}
                            disabled={Boolean(busy) || Boolean(downloadState?.active)}
                            onClick={() => void startDownload(model.id)}
                          >
                            {t('models.download')}
                          </Button>
                        )}
                      </div>
                    </GumCard>
                  )
                })}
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
              className="w-full rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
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
