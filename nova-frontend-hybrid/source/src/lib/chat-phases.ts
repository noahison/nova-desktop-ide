/**
 * Chat working-status phases (no SSE).
 * Combines time-based steps with optional polls of /inference and /code/index.
 */

export type ChatPhaseId = 'analyzing' | 'preparing_model' | 'searching_knowledge' | 'generating'

export interface ChatPhaseStep {
  id: ChatPhaseId
  label: string
  atMs: number
  /** Only include when Smart RAG is enabled — never claim RAG when it is off. */
  requiresRag?: boolean
}

export interface PhasePollHints {
  modelName?: string | null
  /** From normalized inference snapshot */
  modelPhase?: string | null
  runtimePhase?: string | null
  /** Demo/desktop status string (e.g. starting, downloading, ready). */
  status?: string | null
  downloadActive?: boolean
  /** From GET /code/index */
  indexState?: string | null
  ragEnabled?: boolean
}

type TranslateFn = (key: string, opts?: Record<string, string>) => string

export function formatPhaseLabel(
  id: ChatPhaseId,
  t: TranslateFn,
  modelName?: string | null,
): string {
  if (id === 'preparing_model' && modelName) {
    return t('chat.phase.preparingModelNamed', { name: modelName })
  }
  const keys: Record<ChatPhaseId, string> = {
    analyzing: 'chat.phase.analyzing',
    preparing_model: 'chat.phase.preparingModel',
    searching_knowledge: 'chat.phase.searchingKnowledge',
    generating: 'chat.phase.generating',
  }
  return t(keys[id])
}

/** Baseline timed phases (honest: RAG step only when enabled). */
export function plannedPhases(ragEnabled: boolean): ChatPhaseStep[] {
  const steps: ChatPhaseStep[] = [
    { id: 'analyzing', label: '', atMs: 0 },
    { id: 'preparing_model', label: '', atMs: 450 },
  ]
  if (ragEnabled) {
    steps.push({ id: 'searching_knowledge', label: '', atMs: 1100, requiresRag: true })
  }
  steps.push({ id: 'generating', label: '', atMs: ragEnabled ? 2000 : 1400 })
  return steps
}

/** Pick active phase from elapsed time + live poll hints. */
export function resolveActivePhase(
  elapsedMs: number,
  ragEnabled: boolean,
  hints: PhasePollHints = {},
): ChatPhaseId {
  const rag = ragEnabled && hints.ragEnabled !== false

  // Live overrides from pollable desktop sources (never invent RAG).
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
  if (rag && hints.indexState === 'indexing') {
    return 'searching_knowledge'
  }

  const plan = plannedPhases(rag)
  let current: ChatPhaseId = 'analyzing'
  for (const step of plan) {
    if (elapsedMs >= step.atMs) current = step.id
  }
  return current
}

/** Build completed step list up to (and including) the active phase for the collapsible trail. */
export function phaseTrail(
  elapsedMs: number,
  ragEnabled: boolean,
  hints: PhasePollHints,
  t: TranslateFn,
): { id: ChatPhaseId; label: string }[] {
  const active = resolveActivePhase(elapsedMs, ragEnabled, hints)
  const plan = plannedPhases(ragEnabled && hints.ragEnabled !== false)
  const order = plan.map((s) => s.id)
  const activeIdx = order.indexOf(active)
  const modelName = hints.modelName
  return plan
    .filter((_, idx) => idx <= activeIdx)
    .map((step) => ({
      id: step.id,
      label: formatPhaseLabel(step.id, t, modelName),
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
    // Same bubble already on the list — keep as-is.
    if (match.id === optimisticUser.id) return server
    // Server echoed with a different id — drop the local optimistic copy.
    return server.filter((m) => m.id !== optimisticUser.id)
  }
  // Server has not echoed the user yet — keep optimistic at end if missing.
  if (server.some((m) => m.id === optimisticUser.id)) return server
  return [...server, optimisticUser]
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
