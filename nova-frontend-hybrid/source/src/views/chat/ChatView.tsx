import { FolderOpen, MoreHorizontal, PanelLeft, Paperclip, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChatSources } from '@/components/chat/ChatSources'
import { ChatStatusStrip } from '@/components/chat/ChatStatusStrip'
import { WebSearchToggle } from '@/components/chat/WebSearchToggle'
import { RuntimeRecovery } from '@/components/shell/RuntimeRecovery'
import { SendErrorBanner, WorkingIndicator } from '@/components/chat/WorkingIndicator'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { Tabs } from '@/components/ui/Tabs'
import {
  ApiError,
  apiDelete,
  apiGet,
  apiPost,
  apiUpload,
  errorMessage,
  getNovaApi,
  isDemoApi,
  runApi,
} from '@/lib/api'
import {
  formatPhaseLabel,
  phaseTrail,
  prefersReducedMotion,
  reconcileChatMessages,
  resolveActivePhase,
  type ChatPhaseId,
  type PhasePollHints,
} from '@/lib/chat-phases'
import { isPlaceholderChatName, summarizeChatTitle } from '@/lib/chat-title'
import { cn } from '@/lib/cn'
import { asArray } from '@/lib/safe'
import { useToast } from '@/lib/toast'
import { prepareAssistantDisplay } from '@/lib/chat-sources-parse'
import {
  activityWebResultsCount,
  chatRequestWebSearchFlag,
  isWebSearchFailureAnswer,
  normalizeChatSources,
} from '@/lib/web-search'
import { useAppStore } from '@/stores/app-store'
import type { AgentInfo, ChatMessage, ChatSource, ChatSummary, InferenceSnapshot } from '@/types/nova'

type ChatTab = 'chat' | 'browser'

type UiChatMessage = ChatMessage

interface SendFailure {
  localId: string
  text: string
  message: string
  detail?: string
}

interface CompletedSteps {
  /** Match against the echoed user bubble after reconciliation. */
  userText: string
  steps: { id: ChatPhaseId; label: string }[]
}

function newLocalId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function errorDetail(err: unknown): string | undefined {
  if (!(err instanceof ApiError)) return undefined
  if (!err.body || typeof err.body !== 'object') return undefined
  const body = err.body as Record<string, unknown>
  const parts: string[] = []
  if (typeof body.code === 'string' && body.code) parts.push(`code=${body.code}`)
  if (typeof body.reason === 'string' && body.reason) parts.push(body.reason)
  if (err.status) parts.push(`HTTP ${err.status}`)
  return parts.length ? parts.join(' · ') : undefined
}

function modelLabelFromInference(snap: InferenceSnapshot | null | undefined): string | null {
  if (!snap) return null
  return snap.modelLabel || snap.model || snap.byok?.model || null
}

export function ChatView() {
  const { t } = useTranslation()
  const { toast, toastError } = useToast()
  const {
    draftChatPrompt,
    setDraftChatPrompt,
    pendingChatId,
    setPendingChatId,
    pendingAutoSend,
    setPendingAutoSend,
    harnessMode,
    setHarnessMode,
    setView,
    inference,
    webSearchEnabled,
    setWebSearchEnabled,
  } = useAppStore()
  const [tab, setTab] = useState<ChatTab>('chat')
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [messages, setMessages] = useState<UiChatMessage[]>([])
  const [agents, setAgents] = useState<AgentInfo[]>([])
  const [agentMode, setAgentMode] = useState('automatic')
  const [rag, setRag] = useState(true)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [browserUrl, setBrowserUrl] = useState('http://127.0.0.1:5174')
  const [browserResult, setBrowserResult] = useState('')
  const [listOpen, setListOpen] = useState(true)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [phaseId, setPhaseId] = useState<ChatPhaseId | null>(null)
  const [phaseSteps, setPhaseSteps] = useState<{ id: ChatPhaseId; label: string }[]>([])
  const [statusLabel, setStatusLabel] = useState('')
  const [sendFailure, setSendFailure] = useState<SendFailure | null>(null)
  const [completedSteps, setCompletedSteps] = useState<CompletedSteps | null>(null)
  const [webSearchHint, setWebSearchHint] = useState<string | null>(null)
  const [reducedMotion, setReducedMotion] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const optionsRef = useRef<HTMLDivElement>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const sendingRef = useRef(false)
  const optimisticUserRef = useRef<UiChatMessage | null>(null)
  const phaseHintsRef = useRef<PhasePollHints>({})
  const pollTimerRef = useRef<number | null>(null)
  const tickTimerRef = useRef<number | null>(null)
  const sendStartedAtRef = useRef(0)
  const bootHandledRef = useRef(false)
  const webSearchRef = useRef(webSearchEnabled)
  webSearchRef.current = webSearchEnabled
  const ragRef = useRef(rag)
  ragRef.current = rag

  const activeChat = useMemo(() => chats.find((c) => c.id === activeId) ?? null, [activeId, chats])
  const isEmptyThread =
    messages.length === 0 || (messages.length === 1 && messages[0]?.role === 'assistant' && !messages[0]?.optimistic)

  function displayChatName(chat: ChatSummary): string {
    const name = chat.name?.trim()
    if (!name || isPlaceholderChatName(name)) return t('chat.untitled')
    return name
  }

  function stopPhaseTimers() {
    if (pollTimerRef.current != null) {
      window.clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
    if (tickTimerRef.current != null) {
      window.clearInterval(tickTimerRef.current)
      tickTimerRef.current = null
    }
  }

  function applyPhaseUi(elapsedMs: number) {
    const hints = phaseHintsRef.current
    const phaseOpts = {
      ragEnabled: Boolean(hints.ragEnabled),
      webSearchEnabled: Boolean(hints.webSearchEnabled),
    }
    const active = resolveActivePhase(elapsedMs, phaseOpts, hints)
    const translate = (key: string, opts?: Record<string, string>) =>
      opts ? String(t(key, opts)) : String(t(key))
    const trail = phaseTrail(elapsedMs, phaseOpts, hints, translate)
    setPhaseId(active)
    setPhaseSteps(trail)
    setStatusLabel(
      formatPhaseLabel(active, translate, hints.modelName, hints.webResults, hints.webSearchDetail),
    )
  }

  async function refreshPhaseHints() {
    const webOn = webSearchRef.current
    const ragOn = ragRef.current
    const [snap, index] = await Promise.all([
      apiGet<InferenceSnapshot>('/inference').catch(() => null),
      ragOn ? apiGet<{ state?: string }>('/code/index').catch(() => null) : Promise.resolve(null),
    ])
    const activityPhase = snap?.activity?.phase ?? null
    const webResults = activityWebResultsCount(snap?.activity)
    phaseHintsRef.current = {
      ...phaseHintsRef.current,
      modelName: modelLabelFromInference(snap) ?? phaseHintsRef.current.modelName,
      modelPhase: snap?.modelPhase ?? null,
      runtimePhase: snap?.runtimePhase ?? null,
      status: snap?.status ?? null,
      downloadActive: Boolean(snap?.download?.active) || snap?.status === 'downloading',
      indexState: index?.state ?? null,
      ragEnabled: ragOn,
      webSearchEnabled: webOn,
      webSearchActive: webOn && activityPhase === 'web_search',
      generatingActive: activityPhase === 'generating',
      webResults,
      webSearchDetail: snap?.activity?.detail ?? null,
    }
    applyPhaseUi(Date.now() - sendStartedAtRef.current)
  }

  function startWorkingPhases(modelName: string | null) {
    stopPhaseTimers()
    sendStartedAtRef.current = Date.now()
    phaseHintsRef.current = {
      modelName,
      ragEnabled: ragRef.current,
      webSearchEnabled: webSearchRef.current,
      downloadActive: Boolean(inference?.download?.active) || inference?.status === 'downloading',
      modelPhase: inference?.modelPhase ?? null,
      runtimePhase: inference?.runtimePhase ?? null,
      status: inference?.status ?? null,
      webSearchActive: false,
    }
    applyPhaseUi(0)
    tickTimerRef.current = window.setInterval(() => {
      applyPhaseUi(Date.now() - sendStartedAtRef.current)
    }, 200)
    pollTimerRef.current = window.setInterval(() => {
      void refreshPhaseHints()
    }, 900)
    void refreshPhaseHints()
  }

  function finishWorkingPhases() {
    stopPhaseTimers()
    setPhaseId(null)
    setStatusLabel('')
    setPhaseSteps([])
  }

  async function loadChats(preferId?: string | null) {
    const list = await apiGet<ChatSummary[]>('/chats')
    setChats(list)
    const next = preferId && list.some((c) => c.id === preferId) ? preferId : list[0]?.id ?? null
    setActiveId(next)
  }

  async function loadMessages(id: string, optimisticUser: UiChatMessage | null = optimisticUserRef.current) {
    const list = await apiGet<ChatMessage[]>(`/chats/messages?id=${encodeURIComponent(id)}`)
    setMessages(reconcileChatMessages(list, optimisticUser))
  }

  useEffect(() => {
    setReducedMotion(prefersReducedMotion())
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReducedMotion(mq.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  useEffect(() => {
    if (bootHandledRef.current) return
    bootHandledRef.current = true
    void (async () => {
      const agentList = asArray<AgentInfo>(await apiGet<AgentInfo[]>('/agents').catch(() => []))
      setAgents(agentList)
      const ragState = await apiGet<{ enabled: boolean }>('/code/rag').catch(() => ({ enabled: true }))
      setRag(ragState.enabled)
      const preferId = pendingChatId
      const autoText = pendingAutoSend ? draftChatPrompt : ''
      const draftOnly = !pendingAutoSend ? draftChatPrompt : ''
      setPendingChatId(null)
      setPendingAutoSend(false)
      if (!autoText) setDraftChatPrompt('')
      await loadChats(preferId)
      if (autoText.trim()) {
        // Dashboard hand-off: new thread + optimistic send (no backend wait before UI).
        setActiveId(null)
        setMessages([])
        void send(autoText, { forceNewChat: true })
        setDraftChatPrompt('')
      } else if (draftOnly) {
        setInput(draftOnly)
        setDraftChatPrompt('')
      }
    })()
    // Intentionally one-shot on mount for pending dashboard hand-off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!activeId) {
      if (!sendingRef.current) setMessages([])
      return
    }
    if (sendingRef.current) return
    void loadMessages(activeId, null)
  }, [activeId])

  useEffect(() => {
    const behavior = reducedMotion ? 'auto' : 'smooth'
    messagesEndRef.current?.scrollIntoView({ behavior, block: 'end' })
  }, [messages, busy, phaseId, sendFailure, statusLabel, reducedMotion])

  useEffect(() => {
    if (!optionsOpen) return
    const onDoc = (event: MouseEvent) => {
      if (!optionsRef.current?.contains(event.target as Node)) setOptionsOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [optionsOpen])

  useEffect(() => () => stopPhaseTimers(), [])

  async function createChat() {
    const chat = await apiPost<ChatSummary>('/chats', { name: t('chat.untitled') })
    await loadChats(chat.id)
    setListOpen(true)
  }

  async function renameChat(chat: ChatSummary) {
    const name = window.prompt(t('chat.rename'), chat.name)
    if (!name?.trim()) return
    await apiPost('/chats/rename', { id: chat.id, name: name.trim() })
    await loadChats(chat.id)
  }

  async function removeChat(id: string) {
    await apiDelete('/chats', { id })
    await loadChats(null)
  }

  async function send(text = input, opts?: { retryLocalId?: string; forceNewChat?: boolean }) {
    const trimmed = text.trim()
    if (!trimmed || busy) return

    const retryLocalId = opts?.retryLocalId
    const localId = retryLocalId ?? newLocalId('local-u')
    const createdAt = new Date().toISOString()

    // Optimistic UI first (0 ms) — before any backend request.
    setInput('')
    setDraftChatPrompt('')
    setSendFailure(null)
    setCompletedSteps(null)
    setWebSearchHint(null)
    setBusy(true)
    sendingRef.current = true

    const optimisticUser: UiChatMessage = {
      id: localId,
      localId,
      role: 'user',
      text: trimmed,
      createdAt,
      optimistic: true,
      failed: false,
    }
    optimisticUserRef.current = optimisticUser

    if (retryLocalId) {
      setMessages((prev) =>
        prev.map((m) =>
          m.localId === retryLocalId || m.id === retryLocalId
            ? { ...m, failed: false, optimistic: true, text: trimmed }
            : m,
        ),
      )
    } else if (opts?.forceNewChat) {
      setMessages([optimisticUser])
    } else {
      setMessages((prev) => [...prev, optimisticUser])
    }

    startWorkingPhases(modelLabelFromInference(inference))

    let chatId = opts?.forceNewChat ? null : activeId
    try {
      if (!chatId) {
        const chat = await apiPost<ChatSummary>('/chats', { name: t('chat.untitled') })
        chatId = chat.id
        setActiveId(chatId)
        const list = await apiGet<ChatSummary[]>('/chats')
        setChats(list)
      }

      const body: Record<string, unknown> = {
        text: trimmed,
        chatId,
        rag: ragRef.current,
        ...chatRequestWebSearchFlag(webSearchRef.current),
      }
      if (agentMode === 'automatic') body.automatic = true
      else body.agentId = agentMode

      const result = await apiPost<{
        answer: string
        streamable?: boolean
        agent?: { name?: string }
        sources?: ChatSource[]
        webSearch?: { attempted?: boolean; used?: boolean; error?: string }
      }>('/chat', body)

      const phaseOpts = {
        ragEnabled: ragRef.current,
        webSearchEnabled: webSearchRef.current,
      }
      const translate = (key: string, opts?: Record<string, string>) =>
        opts ? String(t(key, opts)) : String(t(key))
      const finalTrail = phaseTrail(
        Date.now() - sendStartedAtRef.current,
        phaseOpts,
        phaseHintsRef.current,
        translate,
      )
      finishWorkingPhases()
      setCompletedSteps({ userText: trimmed, steps: finalTrail })

      // Hard-fail: answer bubble is the primary warning; keep a short hint only if text lacks the prefix.
      if (
        result.webSearch?.error &&
        !isWebSearchFailureAnswer(result.answer ?? '', result.webSearch)
      ) {
        setWebSearchHint(result.webSearch.error)
      }

      const sources = normalizeChatSources(result.sources)
      const serverMessages = await apiGet<ChatMessage[]>(
        `/chats/messages?id=${encodeURIComponent(chatId)}`,
      )
      optimisticUserRef.current = null
      const merged = reconcileChatMessages(serverMessages, null)
      if (sources.length) {
        for (let i = merged.length - 1; i >= 0; i -= 1) {
          if (merged[i]?.role === 'assistant') {
            merged[i] = {
              ...merged[i]!,
              sources: merged[i]!.sources?.length ? merged[i]!.sources : sources,
            }
            break
          }
        }
      }
      setMessages(merged)

      // Title: backend assignChatTitle is async — refresh GET /chats; heuristic rename only if still placeholder.
      await loadChats(chatId)
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await new Promise((r) => window.setTimeout(r, 120))
        const list = await apiGet<ChatSummary[]>('/chats').catch(() => [] as ChatSummary[])
        const current = list.find((c) => c.id === chatId)
        if (current && !isPlaceholderChatName(current.name, trimmed)) {
          setChats(list)
          break
        }
        if (attempt === 3 && current && isPlaceholderChatName(current.name, trimmed)) {
          const fallback = summarizeChatTitle(trimmed)
          if (fallback) {
            await apiPost('/chats/rename', { id: chatId, name: fallback }).catch(() => null)
            await loadChats(chatId)
          }
        }
      }

      if (isDemoApi() && result.streamable && result.answer) {
        const full = result.answer
        const agentName = result.agent?.name
        setMessages((prev) => {
          const next = [...prev]
          const last = next[next.length - 1]
          if (last?.role === 'assistant') next[next.length - 1] = { ...last, text: '', sources }
          return next
        })
        await getNovaApi().streamAssistant(full, (chunk) => {
          setMessages((prev) => {
            const next = [...prev]
            const last = next[next.length - 1]
            if (last?.role === 'assistant') {
              next[next.length - 1] = {
                ...last,
                text: chunk,
                agentName: agentName ?? last.agentName,
                sources: last.sources?.length ? last.sources : sources,
              }
            }
            return next
          })
        })
      }
    } catch (err) {
      finishWorkingPhases()
      const message = errorMessage(err, t('chat.sendFailed'))
      const detail = errorDetail(err)
      setSendFailure({ localId, text: trimmed, message, detail })
      setMessages((prev) =>
        prev.map((m) =>
          m.localId === localId || m.id === localId ? { ...m, failed: true, optimistic: true } : m,
        ),
      )
      optimisticUserRef.current = {
        ...optimisticUser,
        failed: true,
      }
      toastError(message)
    } finally {
      sendingRef.current = false
      setBusy(false)
    }
  }

  const lastMatchingUserIdx = useMemo(() => {
    if (!completedSteps) return -1
    let idx = -1
    messages.forEach((m, i) => {
      if (m.role === 'user' && m.text === completedSteps.userText) idx = i
    })
    return idx
  }, [completedSteps, messages])

  async function onUpload(file: File) {
    if (!activeId) {
      toast(t('chat.new'))
      return
    }
    const uploaded = await runApi(
      () => apiUpload(activeId, file, file.type || 'application/octet-stream'),
      toastError,
    )
    if (uploaded !== null) toast(file.name)
  }

  function focusComposer() {
    const el = document.getElementById('nova-chat-input') as HTMLTextAreaElement | null
    el?.focus()
  }

  const showWorking = busy && phaseId !== null && !sendFailure

  return (
    <div className="chat-workspace relative fade-in" data-list-open={listOpen ? 'true' : 'false'}>
      <aside className="chat-list-panel flex h-full min-h-0 flex-col border-r border-[var(--border)] bg-[var(--panel)]/50">
        <div className="chat-list-header">
          <div className="chat-list-header__title" title={t('nav.chat')}>
            {t('nav.chat')}
          </div>
          <Button
            className="chat-list-header__action h-9 min-h-9 gap-1.5 px-3 text-xs"
            onClick={() => void createChat()}
          >
            <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            <span className="whitespace-nowrap">{t('chat.new')}</span>
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-2">
          {chats.length === 0 ? (
            <EmptyState title={t('empty.noChats')} actionLabel={t('empty.noChatsCta')} onAction={() => void createChat()} />
          ) : (
            chats.map((chat) => (
              <div
                key={chat.id}
                className={cn(
                  'group mb-1 flex min-w-0 items-center gap-1 rounded-md px-2 py-2 text-sm',
                  activeId === chat.id
                    ? 'bg-[var(--elevated)] text-[var(--fg)]'
                    : 'text-[var(--muted-strong)] hover:bg-[var(--elevated)]/60 hover:text-[var(--fg)]',
                )}
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left"
                  onClick={() => {
                    setActiveId(chat.id)
                    if (window.matchMedia('(max-width: 720px)').matches) setListOpen(false)
                  }}
                >
                  {displayChatName(chat)}
                </button>
                <button
                  type="button"
                  className="hidden shrink-0 text-[10px] text-[var(--muted-strong)] group-hover:inline"
                  onClick={() => void renameChat(chat)}
                >
                  {t('chat.rename')}
                </button>
                <button
                  type="button"
                  className="hidden shrink-0 text-[var(--muted)] group-hover:inline"
                  onClick={() => void removeChat(chat.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </aside>

      <section className="chat-main flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-w-0 flex-wrap items-center gap-2 border-b border-[var(--border)] px-3 py-2 sm:px-4">
          <Button
            className="h-8 px-2 lg:hidden"
            variant="ghost"
            aria-label={t('chat.toggleList')}
            onClick={() => setListOpen((open) => !open)}
          >
            <PanelLeft className="h-4 w-4" />
          </Button>

          <select
            value={agentMode}
            onChange={(event) => {
              const value = event.target.value
              setAgentMode(value)
              if (value === 'planner') setHarnessMode('Plan Mode')
              else if (value === 'reviewer') setHarnessMode('Consensus')
              else setHarnessMode('Orchestrator')
            }}
            className="min-w-0 max-w-full flex-1 basis-[12rem] truncate rounded-md border border-[var(--border)] bg-[var(--elevated)] px-2 py-1.5 text-sm text-[var(--fg)] outline-none sm:max-w-[min(100%,22rem)] sm:flex-none"
            title={t('chat.router')}
          >
            <option value="automatic">{t('chat.router')}</option>
            <option value="plan-ui">{t('chat.planMode')}</option>
            <option value="consensus-ui">{t('chat.consensus')}</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>

          <label className="hidden items-center gap-2 text-xs text-[var(--muted-strong)] sm:inline-flex">
            <input
              type="checkbox"
              checked={rag}
              onChange={(event) => {
                const enabled = event.target.checked
                setRag(enabled)
                void apiPost('/code/rag', { enabled })
              }}
            />
            {t('chat.rag')}
            <InfoPopover label={t('chat.rag')}>{t('info.rag')}</InfoPopover>
          </label>

          <WebSearchToggle
            className="hidden sm:inline-flex"
            enabled={webSearchEnabled}
            onChange={setWebSearchEnabled}
            testId="chat-web-toggle"
          />

          <div className="relative sm:hidden" ref={optionsRef}>
            <Button className="h-8 px-2" variant="ghost" aria-label={t('chat.moreOptions')} onClick={() => setOptionsOpen((v) => !v)}>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
            {optionsOpen ? (
              <div className="absolute right-0 top-9 z-30 w-56 rounded-md border border-[var(--border)] bg-[var(--panel)] p-3 shadow-xl">
                <label className="flex items-center gap-2 text-xs text-[var(--muted-strong)]">
                  <input
                    type="checkbox"
                    checked={rag}
                    onChange={(event) => {
                      const enabled = event.target.checked
                      setRag(enabled)
                      void apiPost('/code/rag', { enabled })
                    }}
                  />
                  {t('chat.rag')}
                </label>
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--muted)]">{t('info.rag')}</p>
                <WebSearchToggle
                  className="mt-3 w-full"
                  enabled={webSearchEnabled}
                  onChange={setWebSearchEnabled}
                  showInfo={false}
                  compact
                  testId="chat-web-toggle-mobile"
                />
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--muted)]">{t('info.web')}</p>
              </div>
            ) : null}
          </div>

          <div className="ml-auto hidden text-xs text-[var(--muted-strong)] sm:block">{harnessMode}</div>
        </div>

        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { id: 'chat', label: activeChat ? displayChatName(activeChat) : t('nav.chat') },
            { id: 'browser', label: t('chat.liveBrowser') },
          ]}
          className="min-w-0 shrink-0 px-3 sm:px-4"
        />
        <ChatStatusStrip />
        <RuntimeRecovery />

        {tab === 'chat' ? (
          <>
            <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 py-4 sm:px-4">
              {isEmptyThread && !showWorking && !sendFailure ? (
                <div className="flex h-full min-h-48 flex-col items-center justify-center gap-4 px-4 text-center">
                  <p className="max-w-md text-sm leading-relaxed text-[var(--muted-strong)]">
                    {t('chat.emptyStart')}
                  </p>
                  <div className="flex max-w-xl flex-wrap items-center justify-center gap-2" data-testid="chat-starters">
                    {(['chat.starterLocal', 'chat.starterCode', 'chat.starterExplain'] as const).map((key) => (
                      <Button key={key} variant="secondary" onClick={() => void send(t(key))}>
                        {t(key)}
                      </Button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button
                      onClick={() => {
                        setView('code')
                      }}
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      {t('chat.openWorkspace')}
                    </Button>
                    <Button variant="primary" onClick={focusComposer}>
                      {t('chat.askQuestion')}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
                  {messages.map((message, index) => (
                    <div key={message.id} className="flex flex-col gap-1">
                      <div
                        className={cn(
                          'rounded-lg border border-[var(--border)] px-3 py-2 text-sm',
                          message.role === 'user'
                            ? 'ml-auto bg-[var(--accent-soft)]'
                            : message.role === 'error'
                              ? 'bg-red-500/10 text-red-200'
                              : isWebSearchFailureAnswer(message.text)
                                ? 'border-amber-500/45 bg-amber-500/10 text-amber-50'
                                : 'bg-[var(--panel)]',
                          message.failed ? 'border-red-500/40' : '',
                        )}
                        data-optimistic={message.optimistic ? 'true' : undefined}
                        data-failed={message.failed ? 'true' : undefined}
                        data-web-search-warning={
                          message.role === 'assistant' && isWebSearchFailureAnswer(message.text)
                            ? 'true'
                            : undefined
                        }
                      >
                        {message.agentName ? (
                          <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--muted-strong)]">
                            {message.agentName}
                          </div>
                        ) : null}
                        {message.role === 'assistant' ? (
                          <AssistantBubble text={message.text} sources={message.sources} />
                        ) : (
                          <div className="whitespace-pre-wrap break-words">{message.text}</div>
                        )}
                      </div>
                      {completedSteps &&
                      !showWorking &&
                      !sendFailure &&
                      index === lastMatchingUserIdx ? (
                        <WorkingIndicator
                          statusLabel=""
                          steps={completedSteps.steps}
                          collapsed
                          reducedMotion={reducedMotion}
                        />
                      ) : null}
                    </div>
                  ))}

                  {showWorking ? (
                    <WorkingIndicator
                      statusLabel={statusLabel}
                      steps={phaseSteps}
                      reducedMotion={reducedMotion}
                    />
                  ) : null}

                  {sendFailure ? (
                    <SendErrorBanner
                      message={sendFailure.message || t('chat.sendFailed')}
                      detail={sendFailure.detail}
                      onRetry={() => void send(sendFailure.text, { retryLocalId: sendFailure.localId })}
                      onRestoreInput={() => {
                        setInput(sendFailure.text)
                        focusComposer()
                      }}
                    />
                  ) : null}

                  {webSearchHint && !sendFailure ? (
                    <p
                      className="text-[11px] text-[var(--muted)]"
                      role="status"
                      data-testid="chat-websearch-hint"
                    >
                      {t('chat.webSearchError')}: {webSearchHint}
                    </p>
                  ) : null}

                  <div ref={messagesEndRef} />
                </div>
              )}
            </div>

            <div className="shrink-0 border-t border-[var(--border)] bg-[var(--panel)]/80 p-3 backdrop-blur sm:p-4">
              <div className="mx-auto flex w-full max-w-3xl flex-col gap-2">
                <div className="flex min-w-0 items-end gap-2">
                  <textarea
                    id="nova-chat-input"
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    rows={2}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault()
                        void send()
                      }
                    }}
                    className="min-h-[64px] min-w-0 flex-1 resize-none rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm text-[var(--fg)] outline-none placeholder:text-[var(--muted)]"
                    placeholder={t('dashboard.prompt')}
                  />
                  <input
                    ref={fileRef}
                    type="file"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      if (file) void onUpload(file)
                    }}
                  />
                  <Button className="shrink-0" onClick={() => fileRef.current?.click()} title={t('chat.attach')}>
                    <Paperclip className="h-4 w-4" />
                  </Button>
                  <Button
                    className="shrink-0"
                    variant="primary"
                    disabled={busy || !input.trim()}
                    onClick={() => void send()}
                  >
                    {t('chat.send')}
                  </Button>
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-3 sm:p-4">
            <div className="flex min-w-0 gap-2">
              <input
                value={browserUrl}
                onChange={(event) => setBrowserUrl(event.target.value)}
                className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 text-sm outline-none"
              />
              <Button
                className="shrink-0"
                variant="primary"
                onClick={() => {
                  void apiPost<{ answer: string }>('/browser/task', {
                    task: `Inspect ${browserUrl} and summarize what you see.`,
                  }).then((result) => setBrowserResult(result.answer))
                }}
              >
                {t('chat.runBrowser')}
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4 font-mono text-xs text-[var(--muted-strong)]">
              {browserResult || '—'}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

function AssistantBubble({ text, sources }: { text: string; sources?: ChatSource[] }) {
  const prepared = prepareAssistantDisplay(text, sources)
  return (
    <>
      <div className="whitespace-pre-wrap break-words">{prepared.displayText}</div>
      <ChatSources sources={prepared.sources} />
    </>
  )
}
