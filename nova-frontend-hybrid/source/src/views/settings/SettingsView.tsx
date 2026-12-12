import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LocalEngineSwitcher } from '@/components/models/LocalEngineSwitcher'
import { AboutNotice } from '@/views/settings/AboutNotice'
import { ProductCare } from '@/views/settings/ProductCare'
import { Button } from '@/components/ui/Button'
import { GumCard } from '@/components/ui/GumCard'
import { apiGet, apiPost, BACKEND_GAPS, isDemoApi, runApi } from '@/lib/api'
import { useToast } from '@/lib/toast'
import { useAppStore } from '@/stores/app-store'
import type { PublicConfig, SettingsCategory } from '@/types/nova'

const CATEGORIES: SettingsCategory[] = [
  'general',
  'appearance',
  'agents',
  'models',
  'dictation',
  'git',
  'browser',
  'rag',
  'security',
  'about',
]

export function SettingsView() {
  const { t } = useTranslation()
  const {
    settingsCategory,
    setSettingsCategory,
    locale,
    setLocale,
    theme,
    setTheme,
    magneticHover,
    setMagneticHover,
    compact,
    setCompact,
    fontSize,
    setFontSize,
    harnessMode,
    setHarnessMode,
    localEngine,
    setLocalEngine,
    engineSwitchBusy,
    engineSwitchError,
    inference,
    refreshConfig,
  } = useAppStore()
  const [query, setQuery] = useState('')
  const [config, setConfig] = useState<PublicConfig | null>(null)
  const [ragEnabled, setRagEnabled] = useState(true)
  const [demoColibriMissing, setDemoColibriMissing] = useState(false)
  const [terminalMode, setTerminalMode] = useState<'ask' | 'installs' | 'auto'>(() => {
    const stored = localStorage.getItem('nova.settings.terminalMode')
    return stored === 'ask' || stored === 'auto' || stored === 'installs' ? stored : 'installs'
  })
  const [continueInterrupted, setContinueInterrupted] = useState(
    () => localStorage.getItem('nova.settings.continueInterrupted') !== '0',
  )
  const [audit, setAudit] = useState<unknown[]>([])
  const { toastError } = useToast()

  useEffect(() => {
    void (async () => {
      setConfig(await runApi(() => apiGet<PublicConfig>('/config')))
      const rag = (await runApi(() => apiGet<{ enabled: boolean }>('/code/rag'))) ?? { enabled: true }
      setRagEnabled(rag.enabled)
      setAudit((await runApi(() => apiGet<unknown[]>('/audit'))) ?? [])
      // `/demo/settings` is mock-only — never call on desktop.
      if (isDemoApi()) {
        const extras =
          (await runApi(() => apiGet<Record<string, string | number | boolean>>('/demo/settings'))) ?? {}
        const terminal = extras.terminalMode
        if (typeof terminal === 'string' && ['ask', 'installs', 'auto'].includes(terminal)) {
          setTerminalMode(terminal as 'ask' | 'installs' | 'auto')
        }
        if (typeof extras.continueInterrupted === 'boolean') setContinueInterrupted(extras.continueInterrupted)
        if (typeof extras.colibriRuntimeMissing === 'boolean') {
          setDemoColibriMissing(extras.colibriRuntimeMissing)
        }
      }
    })()
  }, [])

  function persistExtra(patch: Record<string, string | number | boolean>) {
    for (const [key, value] of Object.entries(patch)) {
      localStorage.setItem(`nova.settings.${key}`, String(value))
    }
    if (isDemoApi()) {
      void runApi(() => apiPost('/demo/settings', patch), toastError)
    }
  }

  const labels: Record<SettingsCategory, string> = {
    general: t('settings.general'),
    appearance: t('settings.appearance'),
    agents: t('settings.agents'),
    models: t('settings.models'),
    dictation: t('settings.dictation'),
    git: t('settings.git'),
    browser: t('settings.browser'),
    rag: t('settings.rag'),
    security: t('settings.security'),
    about: t('settings.about'),
  }

  const cards = useMemo(() => {
    const all = [
      {
        id: 'language',
        category: 'general' as const,
        title: t('settings.language'),
        body: (
          <div className="flex gap-2">
            <Button variant={locale === 'de' ? 'primary' : 'subtle'} onClick={() => setLocale('de')}>
              Deutsch
            </Button>
            <Button variant={locale === 'en' ? 'primary' : 'subtle'} onClick={() => setLocale('en')}>
              English
            </Button>
          </div>
        ),
      },
      {
        id: 'workspace',
        category: 'general' as const,
        title: 'Workspace',
        body: <div className="text-sm text-[var(--muted)]">Default folder is managed via the titlebar picker /code/workspace.</div>,
      },
      {
        id: 'theme',
        category: 'appearance' as const,
        title: t('settings.theme'),
        body: (
          <div className="flex gap-2">
            <Button variant={theme === 'dark' ? 'primary' : 'subtle'} onClick={() => setTheme('dark')}>
              Dark
            </Button>
            <Button variant={theme === 'light' ? 'primary' : 'subtle'} onClick={() => setTheme('light')}>
              Light
            </Button>
          </div>
        ),
      },
      {
        id: 'font',
        category: 'appearance' as const,
        title: t('settings.fontSize'),
        body: (
          <input
            type="range"
            min={12}
            max={18}
            value={fontSize}
            onChange={(event) => setFontSize(Number(event.target.value))}
            className="w-full"
          />
        ),
      },
      {
        id: 'magnetic',
        category: 'appearance' as const,
        title: t('settings.magnetic'),
        body: (
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={magneticHover} onChange={(event) => setMagneticHover(event.target.checked)} />
            Enabled
          </label>
        ),
      },
      {
        id: 'compact',
        category: 'appearance' as const,
        title: t('settings.compact'),
        body: (
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={compact} onChange={(event) => setCompact(event.target.checked)} />
            Compact sidebar
          </label>
        ),
      },
      {
        id: 'harness',
        category: 'agents' as const,
        title: 'Default harness',
        body: (
          <select
            value={harnessMode}
            onChange={(event) => setHarnessMode(event.target.value)}
            className="rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
          >
            <option>Orchestrator</option>
            <option>Plan Mode</option>
            <option>Consensus</option>
          </select>
        ),
      },
      {
        id: 'continue',
        category: 'agents' as const,
        title: 'Continue interrupted agents',
        body: (
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={continueInterrupted}
              onChange={(event) => {
                const enabled = event.target.checked
                setContinueInterrupted(enabled)
                localStorage.setItem('nova.settings.continueInterrupted', enabled ? '1' : '0')
                persistExtra({ continueInterrupted: enabled })
              }}
            />
            Enabled
          </label>
        ),
      },
      {
        id: 'local-engine',
        category: 'models' as const,
        title: t('models.enginePicker'),
        body: (
          <div className="space-y-3">
            <LocalEngineSwitcher
              compact
              value={localEngine}
              busy={engineSwitchBusy}
              error={engineSwitchError}
              colibri={inference?.colibri}
              hardware={inference?.hardware}
              onChange={(engine) => {
                void setLocalEngine(engine).then(async () => {
                  const next = await refreshConfig()
                  if (next) setConfig(next)
                })
              }}
            />
            {isDemoApi() ? (
              <label className="inline-flex items-center gap-2 text-sm text-[var(--muted-strong)]">
                <input
                  type="checkbox"
                  checked={demoColibriMissing}
                  onChange={(event) => {
                    const enabled = event.target.checked
                    setDemoColibriMissing(enabled)
                    persistExtra({ colibriRuntimeMissing: enabled })
                  }}
                />
                {t('models.demoColibriMissing')}
              </label>
            ) : null}
          </div>
        ),
      },
      {
        id: 'models-config',
        category: 'models' as const,
        title: 'Cloud pricing / keys',
        body: (
          <div className="space-y-2 text-sm text-[var(--muted)]">
            <div>Model: {config?.model || '—'}</div>
            <div>Key: {config?.maskedApiKey || config?.keySource}</div>
            <div>Engine: {config?.localEngine || localEngine}</div>
            <Button
              onClick={() =>
                void runApi(
                  async () => {
                    await apiPost('/config', {
                      dailyLimitUsd: config?.dailyLimitUsd ?? 5,
                      monthlyLimitUsd: config?.monthlyLimitUsd ?? 25,
                    })
                    return apiGet<PublicConfig>('/config')
                  },
                  toastError,
                ).then((next) => {
                  if (next) setConfig(next)
                })
              }
            >
              Refresh config
            </Button>
          </div>
        ),
      },
      {
        id: 'dictation-settings',
        category: 'dictation' as const,
        title: t('settings.dictation'),
        body: <div className="text-sm text-[var(--muted)]">{t('dictation.hotkeyFixed')}</div>,
      },
      {
        id: 'git-settings',
        category: 'git' as const,
        title: t('settings.git'),
        body: <div className="text-sm text-[var(--muted)]">Auto-commit is controlled per Code-Agent run via allowCommit.</div>,
      },
      {
        id: 'browser-settings',
        category: 'browser' as const,
        title: t('settings.browser'),
        body: <div className="text-sm text-[var(--muted)]">Live browser tasks use POST /browser/task. Proxy/timeouts are owned by Electron main.</div>,
      },
      {
        id: 'rag-settings',
        category: 'rag' as const,
        title: 'Smart RAG',
        body: (
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={ragEnabled}
              onChange={(event) => {
                const enabled = event.target.checked
                setRagEnabled(enabled)
                void runApi(() => apiPost('/code/rag', { enabled }), toastError)
              }}
            />
            Enabled
          </label>
        ),
      },
      {
        id: 'security-settings',
        category: 'security' as const,
        title: 'Terminal approval mode',
        body: (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['ask', 'Immer fragen'],
                  ['installs', 'Nur bei Installationen'],
                  ['auto', 'Automatisch'],
                ] as const
              ).map(([id, label]) => (
                <Button
                  key={id}
                  variant={terminalMode === id ? 'primary' : 'subtle'}
                  onClick={() => {
                    setTerminalMode(id)
                    localStorage.setItem('nova.settings.terminalMode', id)
                    persistExtra({ terminalMode: id })
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>
            <pre className="max-h-40 overflow-auto rounded border border-[var(--border)] p-2 text-xs text-[var(--muted)]">
              {audit.length ? JSON.stringify(audit, null, 2) : 'No audit entries.'}
            </pre>
          </div>
        ),
      },
      {
        id: 'about-nova',
        category: 'about' as const,
        title: t('about.title'),
        body: <AboutNotice />,
      },
      {
        id: 'product-care',
        category: 'about' as const,
        title: t('care.title'),
        body: <ProductCare />,
      },
      {
        id: 'backend-gaps',
        category: 'general' as const,
        title: t('app.notAvailable'),
        body: (
          <div className="space-y-2 text-sm text-[var(--muted-strong)]" data-testid="backend-gaps">
            <p className="text-meta">{t('app.notAvailableHint')}</p>
            <ul className="list-disc space-y-1 pl-5">
              {Object.values(BACKEND_GAPS).map((label) => (
                <li key={label}>
                  {label}
                  {!isDemoApi() ? ` — ${t('app.notAvailable')}` : ' (Demo)'}
                </li>
              ))}
            </ul>
          </div>
        ),
      },
    ]
    const q = query.trim().toLowerCase()
    if (q) {
      return all.filter(
        (card) =>
          card.title.toLowerCase().includes(q) ||
          labels[card.category].toLowerCase().includes(q) ||
          card.id.includes(q),
      )
    }
    return all.filter((card) => card.category === settingsCategory)
  }, [
    audit,
    compact,
    config,
    continueInterrupted,
    demoColibriMissing,
    engineSwitchBusy,
    engineSwitchError,
    fontSize,
    harnessMode,
    inference,
    labels,
    localEngine,
    locale,
    magneticHover,
    query,
    ragEnabled,
    refreshConfig,
    setCompact,
    setFontSize,
    setHarnessMode,
    setLocalEngine,
    setLocale,
    setMagneticHover,
    setTheme,
    settingsCategory,
    t,
    terminalMode,
    theme,
    toastError,
  ])

  return (
    <div className="flex h-full min-h-0 fade-in">
      <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--panel)]/50">
        <div className="border-b border-[var(--border)] p-3">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('settings.search')}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
          />
        </div>
        <div className="flex-1 overflow-auto p-2">
          {CATEGORIES.map((category) => (
            <GumCard
              key={category}
              onClick={() => {
                setQuery('')
                setSettingsCategory(category)
              }}
              className={`mb-1 w-full rounded-md px-3 py-2 text-left text-sm ${
                !query && settingsCategory === category
                  ? 'bg-[var(--elevated)] text-[var(--fg)]'
                  : 'text-[var(--muted)] hover:bg-[var(--elevated)]/60'
              }`}
            >
              {labels[category]}
            </GumCard>
          ))}
        </div>
      </aside>
      <section className="min-w-0 flex-1 overflow-auto p-4">
        <div className="mx-auto grid max-w-3xl gap-3">
          {cards.map((card) => (
            <div key={card.id} className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <div className="mb-3 text-sm font-medium">{card.title}</div>
              {card.body}
            </div>
          ))}
          {cards.length === 0 ? <div className="text-sm text-[var(--muted)]">No matching settings.</div> : null}
        </div>
      </section>
    </div>
  )
}
