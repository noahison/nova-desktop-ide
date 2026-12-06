import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { Tabs } from '@/components/ui/Tabs'
import { apiGet, apiPost, runApi } from '@/lib/api'
import { asArray } from '@/lib/safe'
import { useToast } from '@/lib/toast'
import type { PulseNewsResponse, WorkflowScheduleStatus } from '@/types/nova'

type PulseTab = 'briefing' | 'background'

const TOPICS = [
  { id: 'models', label: 'KI-Modelle' },
  { id: 'agents', label: 'Agenten' },
  { id: 'automation', label: 'Automatisierung' },
] as const

export function PulseView() {
  const { t } = useTranslation()
  const { toastError } = useToast()
  const [tab, setTab] = useState<PulseTab>('briefing')
  const [topics, setTopics] = useState<string[]>(['models', 'agents'])
  const [depth, setDepth] = useState<'simple' | 'detailed'>('simple')
  const [news, setNews] = useState<PulseNewsResponse | null>(null)
  const [briefing, setBriefing] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const [backgroundActive, setBackgroundActive] = useState(false)
  const [schedule, setSchedule] = useState<WorkflowScheduleStatus | null>(null)
  const [limit, setLimit] = useState(10)

  async function reload() {
    const [pulse, background, schedules] = await Promise.all([
      runApi(() => apiGet<PulseNewsResponse>('/pulse/news'), toastError),
      runApi(() => apiGet<{ active: boolean }>('/background'), toastError),
      runApi(() => apiGet<WorkflowScheduleStatus>('/workflows/schedule'), toastError),
    ])
    setNews(pulse)
    setBackgroundActive(Boolean(background?.active))
    setSchedule(schedules)
    if (typeof schedules?.dailyLimit === 'number') setLimit(schedules.dailyLimit)
  }

  useEffect(() => {
    void reload()
  }, [])

  function toggleTopic(id: string) {
    setTopics((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id)
      if (current.length >= 3) return current
      return [...current, id]
    })
  }

  async function generate() {
    if (topics.length === 0) return
    setBusy(true)
    try {
      const result = await apiPost<{
        items?: { title?: string; summary?: string }[]
        title?: string
        body?: string
      }>('/pulse/generate', { topics, depth })
      const fromItems = (result.items ?? [])
        .map((item) => `${item.title ?? ''}\n${item.summary ?? ''}`)
        .filter((block) => block.trim())
        .join('\n\n')
      setBriefing(fromItems || `${result.title ?? 'NOVA Pulse'}\n\n${result.body ?? ''}`)
      await reload()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full flex-col fade-in">
      <div className="border-b border-[var(--border)] px-4 py-3">
        <div className="inline-flex items-center gap-2 text-sm font-semibold">
          {t('pulse.title')}
          <InfoPopover label={t('pulse.title')}>{t('info.pulse')}</InfoPopover>
        </div>
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        className="px-4"
        items={[
          { id: 'briefing', label: 'Briefing' },
          { id: 'background', label: 'Automation' },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {tab === 'briefing' ? (
          <div className="mx-auto grid max-w-4xl gap-4 lg:grid-cols-[320px_1fr]">
            <div className="space-y-4 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <div>
                <div className="mb-2 text-xs text-[var(--muted)]">Depth</div>
                <div className="flex flex-col gap-2">
                  <Button variant={depth === 'simple' ? 'primary' : 'subtle'} onClick={() => setDepth('simple')}>
                    {t('pulse.depthSimple')}
                  </Button>
                  <Button variant={depth === 'detailed' ? 'primary' : 'subtle'} onClick={() => setDepth('detailed')}>
                    {t('pulse.depthDetailed')}
                  </Button>
                </div>
              </div>
              <div>
                <div className="mb-2 text-xs text-[var(--muted)]">Topics</div>
                <div className="flex flex-wrap gap-2">
                  {TOPICS.map((topic) => (
                    <button
                      key={topic.id}
                      type="button"
                      onClick={() => toggleTopic(topic.id)}
                      className={`rounded-md border px-2.5 py-1 text-xs ${
                        topics.includes(topic.id)
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--fg)]'
                          : 'border-[var(--border)] text-[var(--muted)]'
                      }`}
                    >
                      {topic.label}
                    </button>
                  ))}
                </div>
              </div>
              <Button variant="primary" disabled={busy || topics.length === 0} onClick={() => void generate()}>
                {t('pulse.generate')}
              </Button>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <pre className="whitespace-pre-wrap text-sm text-[var(--muted)]">
                {briefing ||
                  asArray<{ title?: string; body?: string; snippet?: string }>(news?.items)
                    .map((item) => `${item.title ?? ''}\n${item.snippet ?? item.body ?? ''}`)
                    .join('\n\n') ||
                  '—'}
              </pre>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-xl space-y-4">
            <label className="flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--panel)] px-4 py-3 text-sm">
              <span>{t('pulse.background')}</span>
              <input
                type="checkbox"
                checked={backgroundActive}
                onChange={(event) => {
                  const active = event.target.checked
                  setBackgroundActive(active)
                  void apiPost('/background', { active }).then(reload)
                  void apiPost('/pulse/settings', { enabled: active })
                }}
              />
            </label>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4 text-sm text-[var(--muted)]">
              <div>
                {t('pulse.interval')}: 10 Minuten (Desktop default 600000 ms)
              </div>
              <div className="mt-3 flex items-center gap-2">
                <span>{t('pulse.budget')}</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={limit}
                  onChange={(event) => setLimit(Number(event.target.value))}
                  className="w-20 rounded-md border border-[var(--border)] bg-[var(--elevated)] px-2 py-1 outline-none"
                />
                <Button
                  onClick={() =>
                    void apiPost('/workflows/schedule/limit', { limit, confirmed: true }).then(reload)
                  }
                >
                  Save
                </Button>
              </div>
              <div className="mt-3">Today: {schedule?.todayCount ?? 0}</div>
              <div className="mt-4 space-y-2">
                {(schedule?.schedules ?? []).map((item) => (
                  <div key={item.workflowId} className="rounded border border-[var(--border)] px-3 py-2 text-xs">
                    {item.workflowId} · {item.interval ?? '—'} · {item.enabled || item.scheduleEnabled ? 'on' : 'off'}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
