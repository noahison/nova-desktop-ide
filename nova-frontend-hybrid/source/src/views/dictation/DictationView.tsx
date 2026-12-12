import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { Tabs } from '@/components/ui/Tabs'
import { apiGet } from '@/lib/api'
import type { DictationCapability } from '@/types/nova'

type DictationTab = 'status' | 'overlay'

/**
 * Settings / status surface for system dictation.
 * Capture + Whisper run in the always-mounted `SystemDictation` component —
 * this view must not register a second onDictationToggle handler.
 */
export function DictationView() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<DictationTab>('status')
  const [capability, setCapability] = useState<DictationCapability | null>(null)
  const [autoPaste, setAutoPaste] = useState(() => localStorage.getItem('nova.dictation.autoPaste') !== '0')
  const [mic, setMic] = useState(() => localStorage.getItem('nova.dictation.mic') ?? 'default')
  const [level, setLevel] = useState(18)

  useEffect(() => {
    void apiGet<DictationCapability>('/dictation').then(setCapability)
  }, [])

  useEffect(() => {
    const id = window.setInterval(() => {
      setLevel(12 + Math.round(Math.random() * 40))
    }, 400)
    return () => window.clearInterval(id)
  }, [])

  const ready = capability?.local.ready
  const windowsOnly = capability?.windowsOnly === true

  return (
    <div className="flex h-full flex-col fade-in">
      <div className="border-b border-[var(--border)] px-4 py-3">
        <div className="inline-flex items-center gap-2 text-sm font-semibold">
          {t('dictation.title')}
          <InfoPopover label={t('dictation.title')}>{t('info.dictation')}</InfoPopover>
        </div>
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        className="px-4"
        items={[
          { id: 'status', label: 'Status' },
          { id: 'overlay', label: 'Overlay' },
        ]}
      />
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {tab === 'status' ? (
          <div className="mx-auto max-w-xl space-y-4">
            {windowsOnly ? (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-50" data-testid="dictation-windows-only" role="status">
                {t('dictation.windowsOnly')}
              </div>
            ) : null}
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <div className="text-sm">
                whisper-cli:{' '}
                <span className={ready ? 'text-emerald-300' : 'text-amber-300'}>
                  {ready ? t('dictation.ready') : t('dictation.notReady')}
                </span>
              </div>
              {capability?.local.reason ? (
                <div className="mt-2 text-xs text-[var(--muted)]">{capability.local.reason}</div>
              ) : null}
            </div>
            {windowsOnly ? null : (
            <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4">
              <div>
                <div className="text-xs text-[var(--muted)]">{t('dictation.hotkey')}</div>
                <div className="mt-1 text-sm">{t('dictation.hotkeyFixed')}</div>
              </div>
              <label className="block text-sm">
                <span className="text-xs text-[var(--muted)]">{t('dictation.mic')}</span>
                <select
                  value={mic}
                  onChange={(event) => {
                    setMic(event.target.value)
                    localStorage.setItem('nova.dictation.mic', event.target.value)
                  }}
                  className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--elevated)] px-3 py-2 outline-none"
                >
                  <option value="default">Default input</option>
                  <option value="mic-1">Microphone 1</option>
                </select>
              </label>
              <div>
                <div className="mb-1 text-xs text-[var(--muted)]">Level</div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--elevated)]">
                  <div className="h-full bg-[var(--accent)] transition-all" style={{ width: `${level}%` }} />
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-sm text-[var(--muted)]">
                <input
                  type="checkbox"
                  checked={autoPaste}
                  onChange={(event) => {
                    setAutoPaste(event.target.checked)
                    localStorage.setItem('nova.dictation.autoPaste', event.target.checked ? '1' : '0')
                  }}
                />
                {t('dictation.autoPaste')}
              </label>
            </div>
            )}
          </div>
        ) : (
          <div className="mx-auto flex max-w-lg flex-col items-center gap-4 pt-10 text-center">
            <p className="text-sm text-[var(--muted)]">{t('dictation.overlayHint')}</p>
            <div className="flex h-24 w-full items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--panel)] text-sm text-[var(--muted)]">
              {t('dictation.hotkeyFixed')}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
