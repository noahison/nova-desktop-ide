import { isDesktopBridgeAvailable } from '@/services/bridge'

export type ApiMode = 'desktop' | 'demo'

export type ConnectionState = 'demo' | 'connected' | 'unreachable' | 'checking'

const TOKEN_RE = /^\/([a-f0-9]{64})\/?$/
const FORCE_KEY = 'nova.api.mode'

let forcedMode: ApiMode | null = null

function readEnvMode(): ApiMode | null {
  try {
    const value = (import.meta as ImportMeta & { env?: Record<string, string> }).env?.VITE_NOVA_API_MODE
    if (value === 'demo' || value === 'mock') return 'demo'
    if (value === 'desktop' || value === 'electron') return 'desktop'
  } catch {
    /* no env */
  }
  return null
}

function readQueryOverride(): ApiMode | null {
  if (typeof window === 'undefined') return null
  const params = new URLSearchParams(window.location.search)
  if (params.get('mock') === '1' || params.get('demo') === '1') return 'demo'
  if (params.get('desktop') === '1' || params.get('real') === '1') return 'desktop'
  return null
}

function readStorageOverride(): ApiMode | null {
  if (typeof window === 'undefined') return null
  try {
    const value = localStorage.getItem(FORCE_KEY)
    if (value === 'demo' || value === 'desktop') return value
  } catch {
    /* ignore */
  }
  return null
}

/** True when URL looks like a live Electron session (token path on 127.0.0.1). */
export function hasDesktopSessionPath(): boolean {
  if (typeof window === 'undefined') return false
  const match = window.location.pathname.match(TOKEN_RE)
  return Boolean(
    match && window.location.hostname === '127.0.0.1' && window.location.protocol === 'http:',
  )
}

export function extractSessionToken(): string | null {
  if (typeof window === 'undefined') return null
  const match = window.location.pathname.match(TOKEN_RE)
  return match?.[1] ?? null
}

/**
 * Resolve API mode.
 * Priority: in-memory force → query → localStorage → VITE_NOVA_API_MODE →
 * tokenized desktop session path → demo.
 */
export function resolveApiMode(): ApiMode {
  if (forcedMode) return forcedMode
  const query = readQueryOverride()
  if (query) return query
  const stored = readStorageOverride()
  if (stored) return stored
  const env = readEnvMode()
  if (env) return env
  if (hasDesktopSessionPath()) return 'desktop'
  return 'demo'
}

export function getApiMode(): ApiMode {
  return resolveApiMode()
}

export function isDemoMode(): boolean {
  return getApiMode() === 'demo'
}

/** @deprecated use isDemoMode */
export function shouldUseDemoMode(): boolean {
  return isDemoMode()
}

export function forceApiMode(mode: ApiMode, persist = true): void {
  forcedMode = mode
  if (persist && typeof window !== 'undefined') {
    try {
      localStorage.setItem(FORCE_KEY, mode)
    } catch {
      /* ignore */
    }
  }
}

export function clearForcedApiMode(): void {
  forcedMode = null
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem(FORCE_KEY)
    } catch {
      /* ignore */
    }
  }
}

/** Whether native dialogs can be offered (bridge present). */
export function canUseNativeDialogs(): boolean {
  return isDesktopBridgeAvailable()
}

/** Features the real desktop backend does not expose (contract §7). */
export const BACKEND_GAPS = {
  windowChrome: 'Window minimize/maximize/close IPC',
  gitInit: 'Dedicated git init REST route',
  vramSlider: 'VRAM % / context token REST sliders',
  planConsensusModes: 'Plan Mode / Consensus as first-class REST modes',
  hotkeyConfig: 'Configurable dictation hotkey API',
  agentsWindow: 'Agents window IPC',
  sseStreams: 'SSE / WebSocket streams',
} as const

export type BackendGap = keyof typeof BACKEND_GAPS
