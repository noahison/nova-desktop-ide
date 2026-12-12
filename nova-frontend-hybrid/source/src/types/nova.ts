export type Locale = 'de' | 'en'
export type ThemeMode = 'dark' | 'light'
export type AppView =
  | 'dashboard'
  | 'chat'
  | 'code'
  | 'models'
  | 'dictation'
  | 'knowledge'
  | 'pulse'
  | 'settings'

export type DictationToggle = 'start' | 'stop' | 'cancel'
export type DictationReport =
  | { phase: 'listening' | 'active' | 'transcribing' }
  | { phase: 'done'; text: string }
  | { phase: 'error'; message?: string }

export interface NovaDesktopApi {
  setLocale?: (locale: Locale) => void
  pickDirectory?: () => Promise<string | null>
  pickModelFile?: () => Promise<string | null>
  onDictationToggle?: (cb: (action: DictationToggle) => void) => () => void
  reportDictation?: (payload: DictationReport) => void
  // Spec extras — optional if a shell ever exposes them
  minimize?: () => void
  maximize?: () => void
  close?: () => void
  openAgentsWindow?: () => void
  /** Open http(s) URL via Electron shell when available. */
  openExternal?: (url: string) => void
  openPath?: (target: string) => Promise<boolean>
}

export interface ChatSource {
  title: string
  url: string
  domain?: string
}

export interface StatusResponse {
  agent: string
  heartbeat: string
  autonomousAvailable: boolean
  heartbeatAvailable: boolean
  selfModificationAvailable: boolean
  reason?: string
  monthlyEstimatedUsd: number
  dailyEstimatedUsd: number
  monthlyLimitUsd: number
  dailyLimitUsd: number
  budgetState: 'ok' | 'warning' | 'exhausted'
  legacyInferenceCents?: number
  legacyTransferCents?: number
  legacyX402Cents?: number
  /** Optional poll hint while a web-enabled chat request runs (demo / future desktop). */
  webSearchActive?: boolean
}

/** Local inference engine id (llama.cpp vs optional Colibri). */
export type LocalEngine = 'llama' | 'colibri'

export type ColibriFit = 'fits' | 'tiered' | 'streaming' | 'too-large' | 'unknown'

export type ColibriTierMode = 'gpu' | 'hybrid' | 'ram' | 'ssd' | 'unavailable' | 'unknown'

export interface ColibriHardware {
  cpu?: string | null
  gpu?: string | null
  gpuBackend?: string | null
  ramGb?: number | null
  ramFreeGb?: number | null
  vramGb?: number | null
  diskFreeGb?: number | null
}

export interface ColibriPlan {
  mode?: string | null
  fit: ColibriFit
  tierMode?: ColibriTierMode | null
  hardware?: ColibriHardware | null
  estimatedTokPerSec?: number | null
  /** Convenience alias of hardware.gpu. */
  gpu?: string | null
  /** Hot / VRAM budget GB. */
  vramGb?: number | null
  /** RAM budget GB. */
  ramGb?: number | null
  notes?: string[]
}

export interface ColibriInfo {
  available: boolean
  /** Missing runtime pieces, e.g. ["python", "colibri.exe"]. */
  runtimeMissing?: string[]
  message?: string | null
  plan?: ColibriPlan | null
}

export interface PublicConfig {
  hasApiKey: boolean
  maskedApiKey: string
  keySource: 'safeStorage' | 'environment' | 'none'
  secureStorageAvailable: boolean
  model: string
  baseURL: string
  dailyLimitUsd: number
  inputPriceUsdPerMillion: number
  outputPriceUsdPerMillion: number
  allowUnknownModelPrices: boolean
  monthlyLimitUsd: number
  secretStorage: string
  /** Active local engine; omit on older backends → treat as llama. */
  localEngine?: LocalEngine
}

export interface ChatSummary {
  id: string
  name: string
  createdAt: string
  updatedAt: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'error'
  text: string
  agentName?: string | null
  createdAt: string
  /** Optional web sources attached to an assistant reply. */
  sources?: ChatSource[]
  /** Client-only local id for optimistic bubbles / reconciliation. */
  localId?: string
  /** True while waiting for the backend to echo this user message. */
  optimistic?: boolean
  /** True when the last send for this optimistic user bubble failed. */
  failed?: boolean
}

export interface AgentInfo {
  id: string
  name: string
  description?: string
  systemPrompt?: string
  model?: string
  skills?: string[]
}

export interface FileNode {
  name: string
  path: string
  type: 'file' | 'directory'
  children?: FileNode[]
}

export interface GitFile {
  path: string
  status: string
}

export interface GitSnapshot {
  available: boolean
  branch: string | null
  files: GitFile[]
  commits: { hash: string; subject: string; date: string }[]
  skipped?: boolean
}

export interface CodingStep {
  action: string
  detail: string
  ok: boolean
}

export interface CodingRun {
  summary: string
  finished: boolean
  steps: CodingStep[]
  changes: { path: string; added: number; removed: number; preview?: string }[]
  tests: { command: string; exitCode: number; output: string; timedOut?: boolean }[]
  corrections?: number
  commit: { hash: string; message: string; files: string[] } | null
}

export interface InferenceActivity {
  phase?: 'idle' | 'web_search' | 'generating' | null
  detail?: string | null
  /** Number of web pages found while phase is web_search (contract / FE poll). */
  webResults?: number | null
}

export interface HardwareProfileView {
  gpuName: string | null
  backend: string
  vramBytes: number | null
  ramBytes: number
  freeDiskBytes: number
  cpuCores: number
  arch: string
}

export interface RuntimeHealthView {
  ok: boolean
  binaryOk: boolean
  portFree: boolean
  fragmentsOk: boolean
  binaryDetail: string | null
  portDetail: string | null
  fragments: string[]
  resumable: string[]
}

export interface InferenceSnapshot {
  mode?: 'local' | 'byok'
  status?: string
  model?: string | null
  modelLabel?: string
  port?: number | null
  hardware?: string
  hardwareProfile?: HardwareProfileView | null
  runtimeHealth?: RuntimeHealthView | null
  selectionReason?: string | null
  download?: {
    active?: boolean
    percent?: number
    downloadedMb?: number
    totalMb?: number
    speedMBs?: number
    targetId?: string
    phase?: string
    error?: string | null
  }
  models?: InferenceModel[]
  gpuPreference?: 'auto' | 'gpu' | 'off'
  setupChoice?: string
  runtimePhase?: string
  /** Derived from sidecar health `engine: { missing, message }` — not the selection id. */
  engineMissing?: boolean
  engineMessage?: string | null
  modelPhase?: string | null
  /**
   * Selected local engine (`llama` | `colibri`), mirrors /config.localEngine.
   * Do not confuse with raw desktop `engine: { missing, message }` sidecar health.
   */
  localEngine?: LocalEngine
  /** Colibri probe/status — present so FE can show Pro readiness even while on llama. */
  colibri?: ColibriInfo | null
  /** Live activity for chat working indicator (web_search / generating). */
  activity?: InferenceActivity | null
  byok?: {
    provider?: string | null
    hasKey?: boolean
    baseURL?: string
    model?: string
  }
  switchable?: boolean
  setup?: Record<string, unknown>
  error?: string
  [key: string]: unknown
}

export interface InferenceModel {
  id: string
  name?: string
  bytes?: number
  sizeGb?: number
  quant?: string
  vramGb?: number
  suitability?: string[]
  installed?: boolean
  recommended?: boolean
  fits?: boolean
  compatibility?: 'green' | 'yellow' | 'red' | string
  /** Optional engine hint when snapshot mixes catalogs. */
  engine?: LocalEngine | string
  format?: string
  [key: string]: unknown
}

export interface DocumentItem {
  id: string
  collection: 'projects' | 'notes' | 'documentation' | string
  title: string
  content: string
  createdAt?: string
}

export interface PromptItem {
  id: string
  name: string
  versions?: { version: number; body: string; createdAt?: string }[]
  body?: string
}

export interface DictationCapability {
  webSpeech: string
  webSpeechNote?: string
  local: {
    engine?: string
    ready: boolean
    reason?: string
    issue?: string
  }
  platform?: string
  windowsOnly?: boolean
}

export interface PulseNewsResponse {
  items: { id?: string; title?: string; body?: string; createdAt?: string; [key: string]: unknown }[]
  status: { enabled?: boolean; [key: string]: unknown }
}

export interface WorkflowScheduleStatus {
  dailyLimit: number
  todayCount: number
  schedules: {
    workflowId: string
    enabled?: boolean
    scheduleEnabled?: boolean
    interval?: string
    dailyTime?: string
    input?: string
  }[]
}

export type SettingsCategory =
  | 'general'
  | 'appearance'
  | 'agents'
  | 'models'
  | 'dictation'
  | 'git'
  | 'browser'
  | 'rag'
  | 'security'
  | 'about'
