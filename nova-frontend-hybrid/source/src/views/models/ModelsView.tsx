import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { Tabs } from '@/components/ui/Tabs'
import { apiGet, apiPost } from '@/lib/api'
import { pickModelFile } from '@/lib/electron-bridge'
import { modelIdOf, modelLabelOf } from '@/lib/inference-label'
import { useAppStore } from '@/stores/app-store'
import type { InferenceModel, InferenceSnapshot } from '@/types/nova'

type ModelsTab = 'library' | 'engine' | 'cloud'

export function ModelsView() {
  const { t } = useTranslation()
  const { inference, refreshInference, setView } = useAppStore()
  const [tab, setTab] = useState<ModelsTab>('library')
  const [snapshot, setSnapshot] = useState<InferenceSnapshot | null>(inference)
  const [query, setQuery] = useState('')
  const [provider, setProvider] = useState<'openai' | 'anthropic' | 'openrouter' | 'custom'>('openrouter')
  const [apiKey, setApiKey] = useState('')
  const [modelId, setModelId] = useState('openrouter/free')
  const [baseURL, setBaseURL] = useState('https://openrouter.ai/api/v1')
  const [busy, setBusy] = useState(false)

  async function reload() {
    const next = await apiGet<InferenceSnapshot>('/inference')
    setSnapshot(next)
    await refreshInference()
  }

  useEffect(() => {
    void reload()
    const onProgress = () => {
      void reload()
    }
    window.addEventListener('nova-demo-inference', onProgress)
    return () => window.removeEventListener('nova-demo-inference', onProgress)
  }, [])

  const models = (snapshot?.models ?? []) as InferenceModel[]
  const filtered = models.filter((model) => {
    const hay = `${model.id} ${model.name ?? ''}`.toLowerCase()
    return hay.includes(query.toLowerCase())
  })

  async function startDownload(modelId?: string) {
    setBusy(true)
    try {
      await apiPost('/inference/setup', { action: 'start', id: modelId })
      await reload()
    } finally {
      setBusy(false)
    }
  }

  async function cancelDownload() {
    await apiPost('/inference/setup', { action: 'cancel' })
    await reload()
  }

  async function loadModel(id: string) {
    setBusy(true)
    try {
      await apiPost('/inference/model', { id })
      await reload()
    } finally {
      setBusy(false)
    }
  }

  async function importGguf() {
    const path = await pickModelFile()
    if (!path) return
    await apiPost('/inference/models/import', { path })
    await reload()
  }

  async function saveByok() {
    await apiPost('/inference/byok', {
      provider,
      apiKey: apiKey || undefined,
      model: modelId,
      baseURL,
    })
    await apiPost('/inference/mode', { mode: 'byok' })
    await reload()
  }

  const downloadState = snapshot?.download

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
        <Button onClick={() => void importGguf()}>{t('models.importFile')}</Button>
      </div>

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
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('models.search')}
              className="rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
            />
            {downloadState?.active ? (
              <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
                <div className="mb-2 flex items-center justify-between text-sm">
                  <span>Download {downloadState.percent ?? 0}%</span>
                  <Button onClick={() => void cancelDownload()}>{t('models.cancel')}</Button>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--elevated)]">
                  <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${downloadState.percent ?? 0}%` }} />
                </div>
                <div className="mt-2 text-xs text-[var(--muted)]">
                  {downloadState.downloadedMb ?? 0} / {downloadState.totalMb ?? 0} MB · {downloadState.speedMBs ?? 0} MB/s
                </div>
              </div>
            ) : null}
            {filtered.length === 0 ? (
              <EmptyState title={t('empty.noModel')} actionLabel={t('empty.noModelCta')} onAction={() => setView('models')} />
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {filtered.map((model) => (
                  <div key={model.id} className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-medium">{model.name ?? model.id}</div>
                        <div className="mt-1 text-xs text-[var(--muted)]">
                          {model.quant ?? '—'} · {model.sizeGb ?? '—'} GB · VRAM {model.vramGb ?? '—'} GB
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
                      {model.installed ? (
                        <Button variant="primary" disabled={busy} onClick={() => void loadModel(model.id)}>
                          {t('models.load')}
                        </Button>
                      ) : (
                        <Button disabled={busy || Boolean(downloadState?.active)} onClick={() => void startDownload(model.id)}>
                          {t('models.download')}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {tab === 'engine' ? (
          <div className="mx-auto max-w-xl space-y-4">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <div className="text-sm">Status: {snapshot?.status ?? 'stopped'}</div>
              <div className="mt-1 text-xs text-[var(--muted)]">
                Mode: {snapshot?.mode ?? 'local'} · Model: {modelLabelOf(snapshot?.model)}
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  disabled={!modelIdOf(snapshot?.model)}
                  onClick={() => {
                    const id = modelIdOf(snapshot?.model)
                    if (id) void loadModel(id)
                  }}
                >
                  {t('models.load')}
                </Button>
                <Button onClick={() => void apiPost('/inference/mode', { mode: 'local' }).then(reload)}>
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
                    variant={snapshot?.gpuPreference === preference ? 'primary' : 'subtle'}
                    onClick={() => void apiPost('/inference/gpu', { preference }).then(reload)}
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
            <Button variant="primary" onClick={() => void saveByok()}>
              Save
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
