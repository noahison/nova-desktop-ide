import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { InfoPopover } from '@/components/ui/InfoPopover'
import { Tabs } from '@/components/ui/Tabs'
import { apiGet } from '@/lib/api'
import { onDictationToggle, reportDictation } from '@/lib/electron-bridge'
import type { DictationCapability } from '@/types/nova'

type DictationTab = 'status' | 'overlay'
type OverlayPhase = 'idle' | 'listening' | 'transcribing' | 'error'

export function DictationView() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<DictationTab>('status')
  const [capability, setCapability] = useState<DictationCapability | null>(null)
  const [autoPaste, setAutoPaste] = useState(() => localStorage.getItem('nova.dictation.autoPaste') !== '0')
  const [mic, setMic] = useState(() => localStorage.getItem('nova.dictation.mic') ?? 'default')
  const [level, setLevel] = useState(18)
  const [phase, setPhase] = useState<OverlayPhase>('idle')
  const [lastText, setLastText] = useState('')

  useEffect(() => {
    void apiGet<DictationCapability>('/dictation').then(setCapability)
  }, [])

  useEffect(() => {
    const id = window.setInterval(() => {
      if (phase === 'listening') setLevel(12 + Math.round(Math.random() * 70))
    }, 120)
    return () => window.clearInterval(id)
  }, [phase])

  useEffect(() => {
    return onDictationToggle((action) => {
      if (action === 'start') {
        setPhase('listening')
        reportDictation({ phase: 'listening' })
      } else {
        setPhase('transcribing')
        reportDictation({ phase: 'transcribing' })
        window.setTimeout(() => {
          setPhase('idle')
          setLastText('Demo transcript')
          reportDictation({ phase: 'done', text: 'Demo transcript' })
        }, 900)
      }
    })
  }, [])

  function simulateListen() {
    setPhase('listening')
    reportDictation({ phase: 'listening' })
    window.setTimeout(() => {
      setPhase('transcribing')
      reportDictation({ phase: 'transcribing' })
      window.setTimeout(() => {
        setPhase('idle')
        setLastText('Lokaler Diktat-Test')
        reportDictation({ phase: 'done', text: 'Lokaler Diktat-Test' })
      }, 1000)
    }, 1500)
  }

  function simulateError() {
    setPhase('error')
    reportDictation({ phase: 'error', message: 'Whisper timeout after 15s' })
  }

  const ready = capability?.local.ready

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
            <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-4 space-y-3">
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
          </div>
        ) : (
          <div className="mx-auto flex max-w-lg flex-col items-center gap-6 pt-10">
            <div className="flex h-40 w-full items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--panel)]">
              {phase === 'listening' ? (
                <div className="flex items-end gap-1">
                  {Array.from({ length: 12 }).map((_, index) => (
                    <span
                      key={index}
                      className="wave-bar w-1.5 rounded-full bg-[var(--accent)]"
                      style={{ height: `${16 + ((index * 17) % 40)}px`, animationDelay: `${index * 0.05}s` }}
                    />
                  ))}
                </div>
              ) : null}
              {phase === 'transcribing' ? <div className="animate-pulse-soft text-sm text-[var(--muted)]">{t('dictation.transcribing')}</div> : null}
              {phase === 'error' ? <div className="text-sm text-red-300">{t('dictation.error')}</div> : null}
              {phase === 'idle' ? <div className="text-sm text-[var(--muted)]">{lastText || 'Idle'}</div> : null}
            </div>
            <div className="flex gap-2">
              <Button variant="primary" onClick={simulateListen}>
                {t('dictation.listening')}
              </Button>
              <Button variant="danger" onClick={simulateError}>
                Timeout
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
