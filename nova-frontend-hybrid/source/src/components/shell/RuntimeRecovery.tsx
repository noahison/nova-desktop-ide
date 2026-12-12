import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { apiGet, apiPost } from '@/lib/api'
import { getNovaDesktop } from '@/services/bridge'
import { useAppStore } from '@/stores/app-store'

/** Turns a broken local engine into four actions instead of a raw sidecar error. */
export function RuntimeRecovery() {
  const { t } = useTranslation()
  const { inference, refreshInference, switchToDemo } = useAppStore()
  const [note, setNote] = useState<string | null>(null)
  const health = inference?.runtimeHealth
  const broken = Boolean(inference?.engineMissing) || health?.ok === false || inference?.runtimePhase === 'unhealthy'
  if (!broken) return null

  async function openLogs() {
    const paths = await apiGet<{ logsDir?: string }>('/diagnostics/paths').catch(() => null)
    const dir = paths?.logsDir
    if (!dir) {
      setNote(t('recovery.logsMissing'))
      return
    }
    const opened = await getNovaDesktop()?.openPath?.(dir)
    setNote(opened ? dir : t('recovery.logsPath', { path: dir }))
  }

  return (
    <div className="border-b border-amber-500/30 bg-amber-500/10 px-3 py-2" data-testid="runtime-recovery" role="status">
      <p className="text-xs text-amber-50">{inference?.engineMessage || health?.binaryDetail || t('recovery.body')}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          onClick={() => {
            void refreshInference()
          }}
        >
          {t('recovery.retry')}
        </Button>
        <Button
          onClick={() => {
            void apiPost('/inference/gpu', { preference: 'off' }).then(() => refreshInference())
          }}
        >
          {t('recovery.cpu')}
        </Button>
        <Button onClick={() => void openLogs()}>{t('recovery.logs')}</Button>
        <Button onClick={() => switchToDemo()}>{t('recovery.demo')}</Button>
      </div>
      {note ? <p className="mt-2 text-[11px] text-amber-100">{note}</p> : null}
    </div>
  )
}
