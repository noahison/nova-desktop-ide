import { BookOpen, FolderOpen, MessageSquarePlus, Mic, Sparkles } from 'lucide-react'
import { useEffect, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { WebSearchToggle } from '@/components/chat/WebSearchToggle'
import { Button } from '@/components/ui/Button'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { Panel } from '@/components/ui/Panel'
import { apiGet, apiPost, runApi } from '@/lib/api'
import { pickDirectory } from '@/lib/electron-bridge'
import { asArray, displayText, logLineText } from '@/lib/safe'
import { statusI18nKey } from '@/lib/status-label'
import { useToast } from '@/lib/toast'
import { useAppStore } from '@/stores/app-store'
import type { AgentInfo, ChatSummary, DocumentItem, InferenceSnapshot } from '@/types/nova'

function trackGum(event: MouseEvent<HTMLButtonElement>) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const box = event.currentTarget.getBoundingClientRect()
  const dx = ((event.clientX - box.left) / box.width - 0.5) * 10
  const dy = ((event.clientY - box.top) / box.height - 0.5) * 8 - 3
  event.currentTarget.style.transform = `translate3d(${dx}px, ${dy}px, 0)`
}

function resetGum(event: MouseEvent<HTMLButtonElement>) {
  event.currentTarget.style.transform = ''
}

interface ActivityItem {
  id: string
  title: string
  detail: string
  time: string
}

export function DashboardView() {
  const { t } = useTranslation()
  const { toastError } = useToast()
  const {
    status,
    setView,
    setDraftChatPrompt,
    setPendingChatId,
    setPendingAutoSend,
    refreshStatus,
    workspaceRoot,
    setWorkspaceRoot,
    inference,
    apiMode,
    webSearchEnabled,
    setWebSearchEnabled,
  } = useAppStore()
  const [prompt, setPrompt] = useState('')
  const [agents, setAgents] = useState(0)
  const [docs, setDocs] = useState(0)
  const [tasks, setTasks] = useState(0)
  const [activity, setActivity] = useState<ActivityItem[]>([])
  const [modelLabel, setModelLabel] = useState('—')

  const canSubmit = Boolean(prompt.trim())

  useEffect(() => {
    void (async () => {
      const [agentList, documents, taskList, chats, logs, snap] = await Promise.all([
        apiGet<AgentInfo[]>('/agents').catch(() => []),
        apiGet<DocumentItem[]>('/documents').catch(() => []),
        apiGet<{ id?: string; title?: string; status?: string }[]>('/tasks').catch(() => []),
        apiGet<ChatSummary[]>('/chats').catch(() => []),
        // Desktop returns `{ time, message }[]` — never treat as React children.
        apiGet<unknown[]>('/logs').catch(() => []),
        apiGet<InferenceSnapshot>('/inference').catch(() => null),
      ])
      const safeAgents = asArray<AgentInfo>(agentList)
      const safeDocs = asArray<DocumentItem>(documents)
      const safeTasks = asArray<{ id?: string; title?: string; status?: string }>(taskList)
      const safeChats = asArray<ChatSummary>(chats)
      const safeLogs = asArray<unknown>(logs)

      setAgents(safeAgents.length)
      setDocs(safeDocs.length)
      setTasks(safeTasks.length)
      setModelLabel(displayText(snap?.modelLabel ?? snap?.model ?? inference?.modelLabel ?? inference?.model))

      const items: ActivityItem[] = []
      for (const chat of safeChats.slice(0, 3)) {
        items.push({
          id: `chat-${chat.id}`,
          title: displayText(chat.name, t('dashboard.activityChat')),
          detail: t('dashboard.activityChat'),
          time: chat.updatedAt ? new Date(chat.updatedAt).toLocaleString() : '',
        })
      }
      for (const task of safeTasks.slice(0, 2)) {
        const statusKey = statusI18nKey(task.status)
        items.push({
          id: `task-${task.id ?? task.title ?? items.length}`,
          title: displayText(task.title, t('dashboard.activityTask')),
          detail: statusKey ? t(statusKey) : displayText(task.status, t('dashboard.activityTask')),
          time: '',
        })
      }
      for (const [index, line] of safeLogs.slice(0, 3).entries()) {
        const text = logLineText(line)
        items.push({
          id: `log-${index}-${text.slice(0, 24)}`,
          title: text,
          detail: t('dashboard.activityLog'),
          time: '',
        })
      }
      if (items.length === 0) {
        items.push({
          id: 'welcome',
          title: t('dashboard.welcomeTitle'),
          detail: t('dashboard.welcomeBody'),
          time: '',
        })
      }
      setActivity(items.slice(0, 6))
      await refreshStatus()
    })()
  }, [inference?.model, inference?.modelLabel, refreshStatus, t])

  /** Immediate switch to chat with draft — no backend wait. */
  function prepareChat() {
    if (!prompt.trim()) return
    const text = prompt.trim()
    setDraftChatPrompt(text)
    setPendingAutoSend(false)
    setPendingChatId(null)
    setPrompt('')
    setView('chat')
  }

  /**
   * Dashboard → Chat in 0 ms: navigate + hand off prompt for optimistic auto-send.
   * Thread create + /chat run asynchronously inside ChatView.
   */
  function startTask() {
    if (!prompt.trim()) return
    const text = prompt.trim()
    setDraftChatPrompt(text)
    setPendingAutoSend(true)
    setPendingChatId(null)
    setPrompt('')
    setView('chat')
  }

  async function openFolder() {
    const path = await pickDirectory()
    if (!path) {
      setView('code')
      return
    }
    const saved = await runApi(
      () => apiPost<{ root: string }>('/code/workspace', { root: path, confirmed: true }),
      toastError,
    )
    if (!saved) return
    setWorkspaceRoot(saved.root)
    setView('code')
  }

  // Spend figures live only in the Verbrauchsblock — KPIs stay non-cost counts.
  const kpis = [
    { label: t('dashboard.assistants'), value: agents, onClick: () => setView('chat') },
    { label: t('dashboard.documents'), value: docs, onClick: () => setView('knowledge') },
    { label: t('dashboard.tasks'), value: tasks, onClick: () => setView('pulse') },
    {
      label: t('dashboard.workspace'),
      value: workspaceRoot ? t('dashboard.workspaceReady') : t('dashboard.workspaceMissing'),
      onClick: () => void openFolder(),
    },
  ]

  const quickActions = [
    {
      id: 'chat',
      label: t('dashboard.quickNewChat'),
      icon: MessageSquarePlus,
      onClick: () => {
        setDraftChatPrompt('')
        setView('chat')
      },
    },
    {
      id: 'folder',
      label: t('dashboard.quickOpenFolder'),
      icon: FolderOpen,
      onClick: () => void openFolder(),
    },
    {
      id: 'knowledge',
      label: t('dashboard.quickKnowledge'),
      icon: BookOpen,
      onClick: () => setView('knowledge'),
    },
    {
      id: 'dictation',
      label: t('dashboard.quickDictation'),
      icon: Mic,
      onClick: () => setView('dictation'),
    },
  ]

  const budgetKey = statusI18nKey(status?.budgetState ?? 'ok')

  return (
    <div className="dashboard-shell h-full overflow-auto p-5 sm:p-6 fade-in">
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 max-w-2xl">
            <div className="inline-flex items-center gap-2 text-[var(--meta)]">
              <Sparkles className="h-4 w-4 text-[var(--accent)]" />
              <span className="text-sm tracking-wide">{t('app.name')}</span>
            </div>
            <h1 className="text-heading mt-2">{t('dashboard.welcomeTitle')}</h1>
            <p className="text-body mt-2">{t('dashboard.welcomeBody')}</p>
          </div>
          <div className="rounded-md border border-[var(--border)] bg-[var(--panel)] px-3 py-2">
            <div className="text-sm text-[var(--muted-strong)]">
              {t('titlebar.model')}: <span className="text-[var(--fg)]">{modelLabel}</span>
            </div>
            <div className="text-meta mt-1">
              {workspaceRoot ? workspaceRoot.split(/[\\/]/).pop() : t('titlebar.noProject')}
              {apiMode === 'demo' ? ` · ${t('app.demoBanner')}` : ''}
            </div>
          </div>
        </div>

        <Panel className="p-5" data-testid="dashboard-start-zone">
          <textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                void startTask()
              }
            }}
            rows={4}
            placeholder={t('dashboard.prompt')}
            className="w-full resize-none bg-transparent text-base leading-relaxed text-[var(--fg)] outline-none placeholder:text-[var(--meta)]"
            aria-label={t('dashboard.prompt')}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <WebSearchToggle
              enabled={webSearchEnabled}
              onChange={setWebSearchEnabled}
              testId="dashboard-web-toggle"
            />
          </div>
          <div className="mt-4 flex flex-wrap items-start gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <Button
                variant="primary"
                disabled={!canSubmit}
                onClick={() => void startTask()}
                data-testid="dashboard-start-task"
                aria-describedby="hint-start-task"
              >
                {t('dashboard.startTask')}
              </Button>
              <span id="hint-start-task" className="text-meta max-w-[14rem]">
                {t('dashboard.startTaskHint')}
              </span>
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <Button
                variant="secondary"
                disabled={!canSubmit}
                onClick={() => void prepareChat()}
                data-testid="dashboard-prepare-chat"
                aria-describedby="hint-prepare-chat"
              >
                {t('dashboard.prepareChat')}
              </Button>
              <span id="hint-prepare-chat" className="text-meta max-w-[14rem]">
                {t('dashboard.prepareChatHint')}
              </span>
            </div>
            <span className="text-meta ml-auto self-center">{t('dashboard.shiftEnter')}</span>
          </div>
          {!canSubmit ? (
            <p className="text-meta mt-3" data-testid="dashboard-empty-hint">
              {t('dashboard.emptyPromptHint')}
            </p>
          ) : null}
        </Panel>

        <div className="dashboard-card-grid" data-testid="dashboard-quick-grid">
          {quickActions.map((action) => {
            const Icon = action.icon
            return (
              <button
                key={action.id}
                type="button"
                onClick={action.onClick}
                onMouseMove={trackGum}
                onMouseLeave={resetGum}
                className="nova-gum flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--panel)] px-3 py-3 text-left hover:border-white/20"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--elevated)] text-[var(--accent)]">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="break-words text-sm font-medium text-[var(--fg)]">{action.label}</span>
              </button>
            )
          })}
        </div>

        <div className="dashboard-card-grid" data-testid="dashboard-kpi-grid">
          {kpis.map((kpi) => (
            <button
              key={kpi.label}
              type="button"
              onClick={kpi.onClick}
              onMouseMove={trackGum}
              onMouseLeave={resetGum}
              className="nova-gum min-w-0 cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--panel)] px-3 py-3 text-left hover:border-white/20"
            >
              <div className="dashboard-card-label">{kpi.label}</div>
              <div className="dashboard-card-value">{kpi.value}</div>
            </button>
          ))}
        </div>

        <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <Panel className="overflow-hidden">
            <div className="border-b border-[var(--border)] px-4 py-3 text-sm font-medium text-[var(--fg)]">
              {t('dashboard.activity')}
            </div>
            <div className="divide-y divide-[var(--border)]">
              {activity.map((item) => (
                <div key={item.id} className="flex items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <div className="break-words text-sm text-[var(--fg)]">{item.title}</div>
                    <div className="text-meta mt-1">{item.detail}</div>
                  </div>
                  {item.time ? <div className="text-meta shrink-0">{item.time}</div> : null}
                </div>
              ))}
            </div>
          </Panel>

          <Panel className="p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-[var(--fg)]">
              {t('dashboard.spend')}
              <InfoPopover label={t('dashboard.localEstimate')}>{t('info.spend')}</InfoPopover>
            </div>
            <p className="text-meta mt-1">{t('dashboard.localEstimate')}</p>
            <div className="mt-4 space-y-3">
              <button
                type="button"
                onClick={() => setView('settings')}
                className="flex w-full items-baseline justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2.5 text-left transition duration-150 hover:border-white/20"
              >
                <span className="text-sm text-[var(--muted-strong)]">
                  {t('dashboard.localEstimate')} · {t('dashboard.periodToday')}
                </span>
                <span className="text-base font-semibold text-[var(--fg)]">
                  ${(status?.dailyEstimatedUsd ?? 0).toFixed(2)}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setView('settings')}
                className="flex w-full items-baseline justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2.5 text-left transition duration-150 hover:border-white/20"
              >
                <span className="text-sm text-[var(--muted-strong)]">
                  {t('dashboard.localEstimate')} · {t('dashboard.periodMonth')}
                </span>
                <span className="text-base font-semibold text-[var(--fg)]">
                  {(status?.monthlyEstimatedUsd ?? 0) > 0
                    ? `$${(status?.monthlyEstimatedUsd ?? 0).toFixed(2)}`
                    : t('dashboard.noBilling')}
                </span>
              </button>
              <div className="text-meta">
                {t('dashboard.budget')}: {budgetKey ? t(budgetKey) : status?.budgetState ?? t('status.ok')}
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  )
}
