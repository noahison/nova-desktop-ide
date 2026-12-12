import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { apiGet, apiPost } from '@/lib/api'
import { getNovaDesktop } from '@/services/bridge'

interface UpdateStatus {
  ok: boolean
  current: string
  latest: string | null
  url: string | null
  updateAvailable: boolean
  error: string | null
}

export function ProductCare() {
  const { t } = useTranslation()
  const [update, setUpdate] = useState<UpdateStatus | null>(null)
  const [exportNote, setExportNote] = useState<string | null>(null)
  const [busy, setBusy] = useState<'update' | 'export' | null>(null)

  return (
    <div className="space-y-4" data-testid="product-care">
      <div>
        <Button
          loading={busy === 'update'}
          onClick={() => {
            setBusy('update')
            void apiGet<UpdateStatus>('/update')
              .then(setUpdate)
              .catch(() => setUpdate({ ok: false, current: '', latest: null, url: null, updateAvailable: false, error: t('care.updateFailed') }))
              .finally(() => setBusy(null))
          }}
        >
          {t('care.checkUpdate')}
        </Button>
        {update ? (
          <p className="mt-2 text-xs text-[var(--muted-strong)]" data-testid="update-status">
            {update.updateAvailable
              ? t('care.updateAvailable', { latest: update.latest ?? '', url: update.url ?? '' })
              : update.error || t('care.updateCurrent', { current: update.current })}
          </p>
        ) : null}
      </div>
      <div>
        <Button
          loading={busy === 'export'}
          onClick={() => {
            setBusy('export')
            void apiPost<{ file?: string; bytes?: number }>('/diagnostics/export', {})
              .then(async (result) => {
                const file = result.file ?? ''
                setExportNote(t('care.exportReady', { file, bytes: result.bytes ?? 0 }))
                if (file) await getNovaDesktop()?.openPath?.(file)
              })
              .catch(() => setExportNote(t('care.exportFailed')))
              .finally(() => setBusy(null))
          }}
        >
          {t('care.export')}
        </Button>
        {exportNote ? <p className="mt-2 break-all text-xs text-[var(--muted-strong)]">{exportNote}</p> : null}
        <p className="mt-2 text-[11px] text-[var(--muted)]">{t('care.exportHint')}</p>
      </div>
    </div>
  )
}
