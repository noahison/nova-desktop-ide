import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { apiGet, forceApiMode, getApiMode, resetNovaApi, type ApiMode, type ConnectionState } from '@/lib/api'
import { setDesktopLocale } from '@/lib/electron-bridge'
import { readWebSearchEnabled, writeWebSearchEnabled } from '@/lib/web-search'
import { getNovaApi } from '@/services/nova-api'
import { hasDesktopSessionPath } from '@/services/mode'
import type {
  AppView,
  InferenceSnapshot,
  Locale,
  SettingsCategory,
  StatusResponse,
  ThemeMode,
} from '@/types/nova'

interface AppState {
  view: AppView
  setView: (view: AppView) => void
  theme: ThemeMode
  setTheme: (theme: ThemeMode) => void
  locale: Locale
  setLocale: (locale: Locale) => void
  magneticHover: boolean
  setMagneticHover: (value: boolean) => void
  compact: boolean
  setCompact: (value: boolean) => void
  sidebarCollapsed: boolean
  toggleSidebarCollapsed: () => void
  narrowViewport: boolean
  fontSize: number
  setFontSize: (value: number) => void
  commandOpen: boolean
  setCommandOpen: (open: boolean) => void
  settingsCategory: SettingsCategory
  setSettingsCategory: (category: SettingsCategory) => void
  workspaceRoot: string | null
  setWorkspaceRoot: (root: string | null) => void
  status: StatusResponse | null
  inference: InferenceSnapshot | null
  refreshStatus: () => Promise<void>
  refreshInference: () => Promise<void>
  draftChatPrompt: string
  setDraftChatPrompt: (value: string) => void
  harnessMode: string
  setHarnessMode: (value: string) => void
  apiMode: ApiMode
  connectionState: ConnectionState
  switchToDemo: () => void
  retryConnection: () => Promise<void>
  pendingChatId: string | null
  setPendingChatId: (id: string | null) => void
  /** When true, ChatView auto-sends `draftChatPrompt` immediately (dashboard → chat). */
  pendingAutoSend: boolean
  setPendingAutoSend: (value: boolean) => void
  /** Shared Web search toggle (Dashboard + Chat); persisted in localStorage. */
  webSearchEnabled: boolean
  setWebSearchEnabled: (value: boolean) => void
}

const AppContext = createContext<AppState | null>(null)

function readStored<T extends string>(key: string, fallback: T): T {
  const value = localStorage.getItem(key)
  return (value as T) || fallback
}

export function AppProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation()
  const [view, setView] = useState<AppView>('dashboard')
  const [theme, setThemeState] = useState<ThemeMode>(() => readStored('nova.theme', 'dark'))
  const [locale, setLocaleState] = useState<Locale>(() => readStored('nova.locale', 'de'))
  const [magneticHover, setMagneticHover] = useState(() => localStorage.getItem('nova.magnetic') !== '0')
  const [compact, setCompact] = useState(() => localStorage.getItem('nova.compact') === '1')
  const [narrowViewport, setNarrowViewport] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 960px)').matches : false,
  )
  const [sidebarForceExpanded, setSidebarForceExpanded] = useState(false)
  const [fontSize, setFontSizeState] = useState(() => Number(localStorage.getItem('nova.fontSize') ?? 14))
  const [commandOpen, setCommandOpen] = useState(false)
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategory>('general')
  const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null)
  const [status, setStatus] = useState<StatusResponse | null>(null)
  const [inference, setInference] = useState<InferenceSnapshot | null>(null)
  const [draftChatPrompt, setDraftChatPrompt] = useState('')
  const [harnessMode, setHarnessMode] = useState('Orchestrator')
  const [pendingChatId, setPendingChatId] = useState<string | null>(null)
  const [pendingAutoSend, setPendingAutoSend] = useState(false)
  const [webSearchEnabled, setWebSearchEnabledState] = useState(() => readWebSearchEnabled())
  const setWebSearchEnabled = useCallback((value: boolean) => {
    setWebSearchEnabledState(value)
    writeWebSearchEnabled(value)
  }, [])
  const [apiMode, setApiMode] = useState<ApiMode>(() => getApiMode())
  const [connectionState, setConnectionState] = useState<ConnectionState>(() =>
    getApiMode() === 'demo' ? 'demo' : 'checking',
  )

  const sidebarCollapsed = narrowViewport ? !sidebarForceExpanded : compact

  const switchToDemo = useCallback(() => {
    forceApiMode('demo')
    resetNovaApi()
    setApiMode('demo')
    setConnectionState('demo')
  }, [])

  const retryConnection = useCallback(async () => {
    if (!hasDesktopSessionPath()) {
      setConnectionState('unreachable')
      return
    }
    setConnectionState('checking')
    forceApiMode('desktop', false)
    resetNovaApi()
    const ok = await getNovaApi().probe()
    if (ok) {
      setApiMode('desktop')
      setConnectionState('connected')
    } else {
      setConnectionState('unreachable')
    }
  }, [])

  const toggleSidebarCollapsed = useCallback(() => {
    if (narrowViewport) {
      setSidebarForceExpanded((value) => !value)
      return
    }
    setCompact((value) => !value)
  }, [narrowViewport])

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next)
    localStorage.setItem('nova.theme', next)
  }, [])

  const setLocale = useCallback(
    (next: Locale) => {
      setLocaleState(next)
      localStorage.setItem('nova.locale', next)
      void i18n.changeLanguage(next)
      setDesktopLocale(next)
    },
    [i18n],
  )

  const setFontSize = useCallback((value: number) => {
    setFontSizeState(value)
    localStorage.setItem('nova.fontSize', String(value))
  }, [])

  const refreshStatus = useCallback(async () => {
    try {
      const next = await apiGet<StatusResponse>('/status')
      setStatus(next)
      setApiMode(getApiMode())
    } catch {
      setApiMode(getApiMode())
    }
  }, [])

  const refreshInference = useCallback(async () => {
    try {
      const next = await apiGet<InferenceSnapshot>('/inference')
      setInference(next)
    } catch {
      /* keep last */
    }
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    document.documentElement.classList.toggle('light', theme === 'light')
    document.documentElement.style.fontSize = `${fontSize}px`
  }, [theme, fontSize])

  useEffect(() => {
    localStorage.setItem('nova.magnetic', magneticHover ? '1' : '0')
  }, [magneticHover])

  useEffect(() => {
    localStorage.setItem('nova.compact', compact ? '1' : '0')
  }, [compact])

  useEffect(() => {
    const media = window.matchMedia('(max-width: 960px)')
    const onChange = () => {
      const next = media.matches
      setNarrowViewport(next)
      if (!next) setSidebarForceExpanded(false)
    }
    onChange()
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    void i18n.changeLanguage(locale)
    setDesktopLocale(locale)
  }, [i18n, locale])

  useEffect(() => {
    void (async () => {
      const mode = getApiMode()
      setApiMode(mode)
      if (mode === 'demo') {
        setConnectionState('demo')
      } else {
        setConnectionState('checking')
        const ok = await getNovaApi().probe()
        if (!ok) {
          setConnectionState('unreachable')
          return
        }
        setConnectionState('connected')
      }
      try {
        await refreshStatus()
        await refreshInference()
        const ws = await apiGet<{ root: string | null }>('/code/workspace')
        setWorkspaceRoot(ws?.root ?? null)
      } catch {
        // Keep shell visible; mark unreachable only when desktop probe already failed paths.
        if (getApiMode() === 'desktop') {
          /* non-fatal: views show empty states / toasts */
        }
      }
    })()
  }, [refreshInference, refreshStatus])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const meta = event.metaKey || event.ctrlKey
      if (meta && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setCommandOpen(true)
      }
      if (event.key === 'Escape') setCommandOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const value = useMemo<AppState>(
    () => ({
      view,
      setView,
      theme,
      setTheme,
      locale,
      setLocale,
      magneticHover,
      setMagneticHover,
      compact,
      setCompact,
      sidebarCollapsed,
      toggleSidebarCollapsed,
      narrowViewport,
      fontSize,
      setFontSize,
      commandOpen,
      setCommandOpen,
      settingsCategory,
      setSettingsCategory,
      workspaceRoot,
      setWorkspaceRoot,
      status,
      inference,
      refreshStatus,
      refreshInference,
      draftChatPrompt,
      setDraftChatPrompt,
      harnessMode,
      setHarnessMode,
      apiMode,
      connectionState,
      switchToDemo,
      retryConnection,
      pendingChatId,
      setPendingChatId,
      pendingAutoSend,
      setPendingAutoSend,
      webSearchEnabled,
      setWebSearchEnabled,
    }),
    [
      view,
      theme,
      setTheme,
      locale,
      setLocale,
      magneticHover,
      compact,
      sidebarCollapsed,
      toggleSidebarCollapsed,
      narrowViewport,
      fontSize,
      setFontSize,
      commandOpen,
      settingsCategory,
      workspaceRoot,
      status,
      inference,
      refreshStatus,
      refreshInference,
      draftChatPrompt,
      harnessMode,
      apiMode,
      connectionState,
      switchToDemo,
      retryConnection,
      pendingChatId,
      pendingAutoSend,
      webSearchEnabled,
      setWebSearchEnabled,
    ],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useAppStore() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useAppStore must be used within AppProvider')
  return ctx
}
