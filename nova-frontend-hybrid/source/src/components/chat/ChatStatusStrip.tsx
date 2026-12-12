import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiGet } from '@/lib/api'
import { useAppStore } from '@/stores/app-store'

interface MonitorSnapshot {
  model?: { label?: string; id?: string } | null
  process?: { vramPercent?: number | null } | null
  session?: { contextPercent?: number | null } | null
}

/** Engine, model, context, VRAM, and web-search state for the open chat. */
export function ChatStatusStrip() {
  const { t } = useTranslation()
  const { inference, webSearchEnabled } = useAppStore()
  const [monitor, setMonitor] = useState<MonitorSnapshot | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = () => {
      void apiGet<MonitorSnapshot>('/inference/monitor')
        .then((next) => {
          if (!cancelled) setMonitor(next)
        })
        .catch(() => {
          if (!cancelled) setMonitor(null)
        })
    }
    load()
    const timer = window.setInterval(load, 4000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  const engine = inference?.localEngine === 'colibri' ? 'Colibri' : 'llama.cpp'
  const model = inference?.modelLabel || monitor?.model?.label || inference?.model || '—'
  const context = monitor?.session?.contextPercent
  const vram = monitor?.process?.vramPercent

  return (
    <div
      className="flex flex-wrap gap-x-3 gap-y-1 border-b border-[var(--border)] px-3 py-1.5 text-[11px] text-[var(--muted)]"
      data-testid="chat-status-strip"
    >
      <span>
        {t('chat.engine')}: <span className="text-[var(--fg)]">{engine}</span>
      </span>
      <span>
        {t('chat.modelNow')}: <span className="text-[var(--fg)]">{model}</span>
      </span>
      <span>
        {t('chat.context')}: <span className="text-[var(--fg)]">{typeof context === 'number' ? `${Math.round(context)}%` : '—'}</span>
      </span>
      <span>
        {t('chat.vram')}: <span className="text-[var(--fg)]">{typeof vram === 'number' ? `${Math.round(vram)}%` : '—'}</span>
      </span>
      <span data-web-search={webSearchEnabled ? 'on' : 'off'}>
        {webSearchEnabled ? t('footer.webOn') : t('footer.webOff')}
      </span>
    </div>
  )
}
