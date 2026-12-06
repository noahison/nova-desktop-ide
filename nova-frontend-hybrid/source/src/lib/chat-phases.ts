/**
 * Chat working-status phases (no SSE).
 * Combines time-based steps with optional polls of /inference and /code/index.
 * Web search phase is timed when enabled; real poll hooks land when the contract provides one.
 */

export type ChatPhaseId =
  | 'analyzing'
  | 'preparing_model'
  | 'searching_web'
  | 'searching_knowledge'
  | 'generating'

export interface ChatPhaseStep {
  id: ChatPhaseId
  label: string
  atMs: number
  requiresRag?: boolean
  requiresWeb?: boolean
}

export interface PhaseOptions {
  ragEnabled?: boolean
  webSearchEnabled?: boolean
}

export interface PhasePollHints {
  modelName?: string | null
  modelPhase?: string | null
  runtimePhase?: string | null
  status?: string | null
  downloadActive?: boolean
  indexState?: string | null
  ragEnabled?: boolean
  webSearchEnabled?: boolean
  /** From GET /inference → activity.phase === "web_search" (contract). */
  webSearchActive?: boolean
  /** From GET /inference → activity.phase === "generating". */
  generatingActive?: boolean
  /** Pages found during web_search (activity.webResults). */
  webResults?: number | null
  /** Raw activity.detail from inference (may already be the German status string). */
  webSearchDetail?: string | null
}

type TranslateFn = (key: string, opts?: Record<string, string>) => string

function asOpts(ragOrOpts: boolean | PhaseOptions, webFallback = false): Required<PhaseOptions> {
  if (typeof ragOrOpts === 'boolean') {
    return { ragEnabled: ragOrOpts, webSearchEnabled: webFallback }
  }
  return {
    ragEnabled: Boolean(ragOrOpts.ragEnabled),
    webSearchEnabled: Boolean(ragOrOpts.webSearchEnabled),
  }
}

export function formatPhaseLabel(
  id: ChatPhaseId,
  t: TranslateFn,
  modelName?: string | null,
  webResults?: number | null,
  webSearchDetail?: string | null,
): string {
  if (id === 'preparing_model' && modelName) {
    return t('chat.phase.preparingModelNamed', { name: modelName })
  }
  if (id === 'searching_web' || id === 'generating') {
    // Prefer backend-authored detail when it already carries the count string (contract §3).
    if (webSearchDetail && /Webseiten gefunden|web pages found/i.test(webSearchDetail)) {
      return id === 'generating' ? `${webSearchDetail} · ${t('chat.phase.generating')}` : webSearchDetail
    }
    if (id === 'searching_web' && typeof webResults === 'number' && webResults >= 1) {
      return t('chat.phase.webResultsFound', { count: String(webResults) })
    }
  }
  const keys: Record<ChatPhaseId, string> = {
    analyzing: 'chat.phase.analyzing',
    preparing_model: 'chat.phase.preparingModel',
    searching_web: 'chat.phase.searchingWeb',
    searching_knowledge: 'chat.phase.searchingKnowledge',
    generating: 'chat.phase.generating',
  }
  return t(keys[id])
}

/** Baseline timed phases (honest: RAG/web only when enabled). */
export function plannedPhases(ragOrOpts: boolean | PhaseOptions = false, webFallback = false): ChatPhaseStep[] {
  const { ragEnabled, webSearchEnabled } = asOpts(ragOrOpts, webFallback)
  const steps: ChatPhaseStep[] = [
    { id: 'analyzing', label: '', atMs: 0 },
    { id: 'preparing_model', label: '', atMs: 400 },
  ]
  let cursor = 900
  if (webSearchEnabled) {
    steps.push({ id: 'searching_web', label: '', atMs: cursor, requiresWeb: true })
    cursor += 700
  }
  if (ragEnabled) {
    steps.push({ id: 'searching_knowledge', label: '', atMs: cursor, requiresRag: true })
    cursor += 700
  }
  steps.push({ id: 'generating', label: '', atMs: cursor })
  return steps
}

/** Pick active phase from elapsed time + live poll hints. */
export function resolveActivePhase(
  elapsedMs: number,
  ragOrOpts: boolean | PhaseOptions = false,
  hints: PhasePollHints = {},
  webFallback = false,
): ChatPhaseId {
  const opts = asOpts(ragOrOpts, webFallback)
  const rag = opts.ragEnabled && hints.ragEnabled !== false
  const web = opts.webSearchEnabled && hints.webSearchEnabled !== false

  const status = hints.status ?? null
  if (
    hints.downloadActive ||
    hints.modelPhase === 'downloading' ||
    hints.modelPhase === 'verifying' ||
    hints.runtimePhase === 'starting' ||
    hints.runtimePhase === 'missing_binary' ||
    status === 'starting' ||
    status === 'downloading' ||
    status === 'verifying' ||
    status === 'missing_binary'
  ) {
    return 'preparing_model'
  }
  if (web && hints.webSearchActive) {
    return 'searching_web'
  }
  if (hints.generatingActive) {
    return 'generating'
  }
  if (rag && hints.indexState === 'indexing') {
    return 'searching_knowledge'
  }

  const plan = plannedPhases({ ragEnabled: rag, webSearchEnabled: web })
  let current: ChatPhaseId = 'analyzing'
  for (const step of plan) {
    if (elapsedMs >= step.atMs) current = step.id
  }
  return current
}

export function phaseTrail(
  elapsedMs: number,
  ragOrOpts: boolean | PhaseOptions,
  hints: PhasePollHints,
  t: TranslateFn,
  webFallback = false,
): { id: ChatPhaseId; label: string }[] {
  const opts = asOpts(ragOrOpts, webFallback)
  const rag = opts.ragEnabled && hints.ragEnabled !== false
  const web = opts.webSearchEnabled && hints.webSearchEnabled !== false
  const active = resolveActivePhase(elapsedMs, { ragEnabled: rag, webSearchEnabled: web }, hints)
  const plan = plannedPhases({ ragEnabled: rag, webSearchEnabled: web })
  const order = plan.map((s) => s.id)
  const activeIdx = order.indexOf(active)
  const modelName = hints.modelName
  const webResults = hints.webResults
  const webSearchDetail = hints.webSearchDetail
  return plan
    .filter((_, idx) => idx <= activeIdx)
    .map((step) => ({
      id: step.id,
      label: formatPhaseLabel(step.id, t, modelName, webResults, webSearchDetail),
    }))
}

/**
 * After a successful /chat, merge server messages with an optimistic user bubble
 * so we never show the same user text twice.
 */
export function reconcileChatMessages<T extends { id: string; role: string; text: string }>(
  server: T[],
  optimisticUser: T | null,
): T[] {
  if (!optimisticUser) return server
  const match = [...server]
    .reverse()
    .find((m) => m.role === 'user' && m.text === optimisticUser.text)
  if (match) {
    if (match.id === optimisticUser.id) return server
    return server.filter((m) => m.id !== optimisticUser.id)
  }
  if (server.some((m) => m.id === optimisticUser.id)) return server
  return [...server, optimisticUser]
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
