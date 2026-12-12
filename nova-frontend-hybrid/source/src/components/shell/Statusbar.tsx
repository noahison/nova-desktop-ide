import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MagnetButton } from '@/components/ui/MagnetButton'
import { apiGet } from '@/lib/api'
import { useAppStore } from '@/stores/app-store'
import type { GitSnapshot } from '@/types/nova'

export function Statusbar() {
  const { t } = useTranslation()
  const { workspaceRoot, inference, harnessMode, status, setView, webSearchEnabled } = useAppStore()
  const [git, setGit] = useState<GitSnapshot | null>(null)

  useEffect(() => {
    if (!workspaceRoot) {
      setGit(null)
      return
    }
    void apiGet<GitSnapshot>('/code/git')
      .then(setGit)
      .catch(() => setGit(null))
  }, [workspaceRoot])

  const changes = git?.files?.length ?? 0
  const branch = git?.available ? git.branch ?? '—' : '—'
  const model = inference?.model ?? '—'
  const hardware = String(inference?.hardware ?? 'CPU')

  return (
    <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-[var(--border)] bg-[var(--panel)] px-3 font-mono text-[11px] text-[var(--muted)]">
      <MagnetButton type="button" className="transition duration-150 hover:text-[var(--fg)]" onClick={() => setView('code')}>
        {t('footer.branch')}: <span className="text-[var(--fg)]">{branch}</span>
      </MagnetButton>
      <MagnetButton type="button" className="transition duration-150 hover:text-[var(--fg)]" onClick={() => setView('code')}>
        {t('footer.changes')}: <span className="text-[var(--fg)]">{changes}</span>
      </MagnetButton>
      <MagnetButton type="button" className="transition duration-150 hover:text-[var(--fg)]" onClick={() => setView('settings')}>
        {t('footer.errors')}: <span className="text-[var(--fg)]">{status?.budgetState === 'exhausted' ? 1 : 0}</span>
      </MagnetButton>
      <MagnetButton type="button" className="transition duration-150 hover:text-[var(--fg)]" onClick={() => setView('chat')}>
        {t('footer.harness')}: <span className="text-[var(--fg)]">{harnessMode}</span>
      </MagnetButton>
      <div className="flex-1" />
      <span
        data-testid="statusbar-web-search"
        data-web-search={webSearchEnabled ? 'on' : 'off'}
        className={webSearchEnabled ? 'text-amber-200' : ''}
        title={webSearchEnabled ? t('chat.webNetwork') : t('chat.webLocalOnly')}
      >
        {webSearchEnabled ? t('footer.webOn') : t('footer.webOff')}
      </span>
      <MagnetButton type="button" className="transition duration-150 hover:text-[var(--fg)]" onClick={() => setView('models')}>
        {model} · {t('footer.hardware')}: {hardware}
      </MagnetButton>
    </footer>
  )
}
