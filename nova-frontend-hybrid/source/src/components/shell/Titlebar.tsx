import { Bot, FolderOpen, Minus, Search, Square, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { MagnetButton } from '@/components/ui/MagnetButton'
import { pickDirectory, tryOpenAgentsWindow, tryWindowControl } from '@/lib/electron-bridge'
import { apiPost, runApi } from '@/lib/api'
import { getNovaBuildId } from '@/lib/build-id'
import { folderName, shortenPath } from '@/lib/paths'
import { useToast } from '@/lib/toast'
import { useAppStore } from '@/stores/app-store'

export function Titlebar() {
  const { t } = useTranslation()
  const { toast, toastError } = useToast()
  const { workspaceRoot, setWorkspaceRoot, inference, setView, setCommandOpen, apiMode } = useAppStore()
  const modelLabel = inference?.modelLabel || inference?.model || t('titlebar.model')
  const hardware = String(inference?.hardware ?? 'CPU')
  const buildId = getNovaBuildId()

  async function openFolder() {
    const path = await pickDirectory()
    if (!path) {
      toast(t('app.demoBanner'))
      return
    }
    const saved = await runApi(
      () => apiPost<{ root: string }>('/code/workspace', { root: path, confirmed: true }),
      toastError,
    )
    if (!saved) return
    setWorkspaceRoot(saved.root)
    toast(folderName(saved.root))
  }

  function windowAction(action: 'minimize' | 'maximize' | 'close') {
    if (!tryWindowControl(action)) toast(`${action} · Demo`)
  }

  return (
    <header className="app-region-drag flex h-11 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--panel)]/90 px-3 backdrop-blur">
      <div className="flex items-center gap-2 pr-2">
        <div className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--elevated)] text-[10px] font-semibold tracking-[0.18em]">
          N
        </div>
        <div className="leading-tight">
          <div className="text-xs font-semibold tracking-wide">{t('app.name')}</div>
          <div className="text-[10px] text-[var(--muted)]">{t('app.tagline')}</div>
        </div>
      </div>

      <MagnetButton
        title={workspaceRoot ?? t('titlebar.noProject')}
        onClick={() => void openFolder()}
        className="app-region-no-drag inline-flex max-w-[220px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--elevated)] px-2 py-1 text-xs text-[var(--muted)] transition hover:text-[var(--fg)]"
      >
        <FolderOpen className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{workspaceRoot ? folderName(workspaceRoot) : t('titlebar.noProject')}</span>
        {workspaceRoot ? (
          <span className="hidden truncate text-[10px] opacity-60 lg:inline">{shortenPath(workspaceRoot, 28)}</span>
        ) : null}
      </MagnetButton>

      <MagnetButton
        onClick={() => setCommandOpen(true)}
        className="app-region-no-drag ml-1 hidden items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--bg)]/60 px-3 py-1.5 text-xs text-[var(--muted)] transition hover:border-white/15 hover:text-[var(--fg)] sm:inline-flex"
      >
        <Search className="h-3.5 w-3.5" />
        <span>{t('titlebar.command')}</span>
        <kbd className="rounded border border-[var(--border)] px-1.5 py-0.5 font-mono text-[10px]">Ctrl+K</kbd>
      </MagnetButton>

      <div className="flex-1" />

      <span
        className="app-region-no-drag hidden rounded-md border border-[var(--border)] px-2 py-1 font-mono text-[10px] text-[var(--muted-strong)] lg:inline"
        data-testid="hybrid-build-id"
        title={`Hybrid Build ${buildId}`}
      >
        Hybrid Build {buildId}
      </span>

      <span
        className="app-region-no-drag hidden rounded-md border border-[var(--border)] px-2 py-1 text-[10px] text-[var(--muted-strong)] md:inline"
        data-testid="api-mode-indicator"
        title={apiMode === 'demo' ? t('app.demoBanner') : t('app.connectedBanner')}
      >
        {apiMode === 'demo' ? t('app.demoBanner') : t('app.connectedBanner')}
      </span>

      <MagnetButton
        onClick={() => setView('models')}
        className="app-region-no-drag inline-flex items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--elevated)] px-2 py-1 text-xs"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
        <span className="max-w-[140px] truncate font-medium">{modelLabel}</span>
        <span className="text-[var(--muted)]">{hardware}</span>
      </MagnetButton>

      <Button
        className="app-region-no-drag h-7 px-2"
        variant="ghost"
        onClick={() => {
          if (!tryOpenAgentsWindow()) setView('chat')
        }}
      >
        <Bot className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">{t('titlebar.agents')}</span>
      </Button>

      <div className="app-region-no-drag ml-1 flex items-center">
        <MagnetButton className="rounded p-1.5 text-[var(--muted)] hover:bg-[var(--elevated)]" onClick={() => windowAction('minimize')} aria-label="Minimize">
          <Minus className="h-3.5 w-3.5" />
        </MagnetButton>
        <MagnetButton className="rounded p-1.5 text-[var(--muted)] hover:bg-[var(--elevated)]" onClick={() => windowAction('maximize')} aria-label="Maximize">
          <Square className="h-3 w-3" />
        </MagnetButton>
        <MagnetButton className="rounded p-1.5 text-[var(--muted)] hover:bg-red-500/20 hover:text-red-300" onClick={() => windowAction('close')} aria-label="Close">
          <X className="h-3.5 w-3.5" />
        </MagnetButton>
      </div>
    </header>
  )
}
