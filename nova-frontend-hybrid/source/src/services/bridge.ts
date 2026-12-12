import type { DictationReport, DictationToggle, Locale, NovaDesktopApi } from '@/types/nova'

function readBridge(): NovaDesktopApi | undefined {
  if (typeof window === 'undefined') return undefined
  return window.novaDesktop ?? window.electronAPI
}

export function isDesktopBridgeAvailable(): boolean {
  return Boolean(readBridge())
}

export function getNovaDesktop(): NovaDesktopApi | undefined {
  return readBridge()
}

/** Native folder picker only — no mock path. Callers decide demo fallback. */
export async function pickDirectoryNative(): Promise<string | null> {
  const bridge = readBridge()
  if (!bridge?.pickDirectory) return null
  try {
    return await bridge.pickDirectory()
  } catch {
    return null
  }
}

export async function pickModelFileNative(): Promise<string | null> {
  const bridge = readBridge()
  if (!bridge?.pickModelFile) return null
  try {
    return await bridge.pickModelFile()
  } catch {
    return null
  }
}

export function setDesktopLocale(locale: Locale): void {
  try {
    readBridge()?.setLocale?.(locale)
  } catch {
    /* browser / missing bridge */
  }
}

export function onDictationToggle(callback: (action: DictationToggle) => void): () => void {
  const bridge = readBridge()
  if (!bridge?.onDictationToggle) return () => undefined
  try {
    return bridge.onDictationToggle(callback)
  } catch {
    return () => undefined
  }
}

export function reportDictation(payload: DictationReport): void {
  try {
    readBridge()?.reportDictation?.(payload)
  } catch {
    /* no-op */
  }
}

export function tryWindowControl(action: 'minimize' | 'maximize' | 'close'): boolean {
  const bridge = readBridge() as NovaDesktopApi & Record<string, unknown>
  const fn = bridge?.[action]
  if (typeof fn !== 'function') return false
  try {
    ;(fn as () => void)()
    return true
  } catch {
    return false
  }
}

export function tryOpenAgentsWindow(): boolean {
  const bridge = readBridge()
  if (typeof bridge?.openAgentsWindow !== 'function') return false
  try {
    bridge.openAgentsWindow()
    return true
  } catch {
    return false
  }
}

/** Open http(s) links via Electron shell.openExternal when present; else window.open with noopener. */
export function openExternalUrl(url: string): boolean {
  const trimmed = url.trim()
  if (!/^https?:\/\//i.test(trimmed)) return false
  const bridge = readBridge()
  if (typeof bridge?.openExternal === 'function') {
    try {
      bridge.openExternal(trimmed)
      return true
    } catch {
      /* fall through */
    }
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(trimmed, '_blank', 'noopener,noreferrer')
    return true
  }
  return false
}
