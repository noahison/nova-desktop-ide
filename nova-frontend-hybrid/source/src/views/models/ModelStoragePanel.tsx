import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { apiDelete, apiGet } from '@/lib/api'

interface ManagedFile {
  id: string
  label: string
  kind: 'gguf' | 'colibri'
  path: string
  bytes: number
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  const gib = bytes / 1024 ** 3
  if (gib >= 1) return `${gib.toFixed(2)} GB`
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`
}

/** On-disk model location, size, and delete for files inside the models folder. */
export function ModelStoragePanel() {
  const { t } = useTranslation()
  const [root, setRoot] = useState('')
  const [files, setFiles] = useState<ManagedFile[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  async function reload() {
    const next = await apiGet<{ root?: string; files?: ManagedFile[] }>('/inference/models/files').catch(() => null)
    setRoot(next?.root ?? '')
    setFiles(next?.files ?? [])
  }

  useEffect(() => {
    void reload()
  }, [])

  return (
    <section className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4" data-testid="model-storage">
      <h2 className="text-sm font-semibold">{t('models.storageTitle')}</h2>
      <p className="mt-1 break-all text-xs text-[var(--muted)]">
        {t('models.storageRoot')}: {root || '—'}
      </p>
      {files.length === 0 ? <p className="mt-3 text-xs text-[var(--muted)]">{t('models.storageEmpty')}</p> : null}
      <ul className="mt-3 space-y-2">
        {files.map((file) => (
          <li key={file.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="min-w-0">
              <div className="font-medium">{file.label}</div>
              <div className="break-all text-[11px] text-[var(--muted)]">
                {file.kind === 'colibri' ? 'MoE' : 'GGUF'} · {formatBytes(file.bytes)} · {file.path}
              </div>
            </div>
            <Button
              loading={busy === file.id}
              onClick={() => {
                if (!window.confirm(t('models.storageDeleteConfirm', { name: file.label }))) return
                setBusy(file.id)
                void apiDelete<{ ok?: boolean; message?: string }>('/inference/models/files', { id: file.id })
                  .then((result) => {
                    setNote(result.message ?? t('models.storageDeleted'))
                    return reload()
                  })
                  .catch(() => setNote(t('models.storageDeleteFailed')))
                  .finally(() => setBusy(null))
              }}
            >
              {t('models.delete')}
            </Button>
          </li>
        ))}
      </ul>
      {note ? <p className="mt-2 text-xs text-[var(--muted-strong)]">{note}</p> : null}
    </section>
  )
}
