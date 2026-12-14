import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError, apiGet, apiPost, errorMessage } from '@/lib/api'
import { onDictationToggle, reportDictation } from '@/lib/electron-bridge'
import { createMicrophoneCapture, type PcmCapture } from '@/lib/local-capture'
import {
  createWebSpeechSession,
  deadline,
  joinPieces,
  LOCAL_TRANSCRIBE_WAIT_MS,
  type SpeechLike,
} from '@/lib/speech-dictation'
import i18n from '@/lib/i18n'

const STATUS_WAIT_MS = 4_000

/**
 * Always-mounted global push-to-talk listener for the hybrid shell.
 * Without this, Electron main enters TRANSCRIBING and never receives done/error,
 * leaving the overlay stuck on "Nova schreibt …".
 */
export function SystemDictation() {
  const { i18n: i18next } = useTranslation()
  const captureRef = useRef<PcmCapture | null>(null)
  const speechRef = useRef<SpeechLike | null>(null)
  const spokenRef = useRef('')
  const modeRef = useRef<'idle' | 'starting' | 'local' | 'speech' | 'finishing'>('idle')
  const generation = useRef(0)

  useEffect(() => {
    let chain = Promise.resolve()
    const unexpected = () => {
      modeRef.current = 'idle'
      reportDictation({
        phase: 'error',
        message: tError('local-failed'),
      })
    }
    const unsubscribe = onDictationToggle((action) => {
      // A start that is still waiting for the microphone must never hold back stop/cancel:
      // otherwise main waits for a report that can no longer arrive (transcribe watchdog).
      if (action === 'start') {
        void start().catch(unexpected)
        return
      }
      const task = () => (action === 'cancel' ? cancel() : stop())
      if (modeRef.current === 'starting') {
        void task().catch(unexpected)
        return
      }
      chain = chain.then(task).catch(unexpected)
    })
    return () => {
      unsubscribe()
      generation.current += 1
      const capture = captureRef.current
      captureRef.current = null
      void capture?.stop().catch(() => undefined)
      try {
        speechRef.current?.abort()
      } catch {
        /* already gone */
      }
      speechRef.current = null
      modeRef.current = 'idle'
    }

    function tError(code: string): string {
      const key = `dictation.errors.${code}`
      return i18n.exists(key) ? i18n.t(key) : i18n.t('dictation.errors.ended')
    }

    function failure(error: unknown): string {
      const raw = error instanceof ApiError ? error.code : undefined
      const code = raw?.replace(/_/g, '-')
      if (code && i18n.exists(`dictation.errors.${code}`)) return i18n.t(`dictation.errors.${code}`)
      return errorMessage(error, tError('local-failed'))
    }

    function speechLocale(): string {
      return (i18next.language || 'de').toLowerCase().startsWith('en') ? 'en-US' : 'de-DE'
    }

    async function cancel(): Promise<void> {
      if (modeRef.current === 'idle') return
      generation.current += 1
      const capture = captureRef.current
      captureRef.current = null
      const speech = speechRef.current
      speechRef.current = null
      modeRef.current = 'idle'
      void capture?.stop().catch(() => undefined)
      try {
        speech?.abort()
      } catch {
        /* ignore */
      }
      spokenRef.current = ''
      // Main already moved to ERROR_AUTO_CLOSE; no extra report needed, but
      // a redundant error is harmless if main is still waiting.
      reportDictation({ phase: 'error', message: tError('ended') })
    }

    async function start(): Promise<void> {
      if (modeRef.current !== 'idle') return
      const token = generation.current
      modeRef.current = 'starting'
      reportDictation({ phase: 'listening' })
      try {
        const status = await deadline(
          apiGet<{ local?: { ready?: boolean } }>('/dictation'),
          STATUS_WAIT_MS,
          () => new Error('dictation status timed out'),
        )
        if (token !== generation.current) return
        if (status?.local?.ready === true) {
          const capture = createMicrophoneCapture(() => {
            if (token === generation.current) reportDictation({ phase: 'active' })
          })
          await capture.start()
          if (token !== generation.current) {
            await capture.stop().catch(() => undefined)
            return
          }
          captureRef.current = capture
          modeRef.current = 'local'
          return
        }
        const speech = createWebSpeechSession()
        if (token !== generation.current) return
        if (!speech) {
          modeRef.current = 'idle'
          reportDictation({ phase: 'error', message: tError('unsupported') })
          return
        }
        spokenRef.current = ''
        speech.lang = speechLocale()
        speech.continuous = true
        speech.interimResults = true
        speech.onresult = (event) => {
          if (token !== generation.current) return
          let finalChunk = ''
          for (let index = event.resultIndex; index < event.results.length; index += 1) {
            const result = event.results[index]
            const transcript = result?.[0]?.transcript ?? ''
            if (result?.isFinal && transcript) finalChunk += transcript
          }
          if (finalChunk) spokenRef.current = joinPieces(spokenRef.current, finalChunk)
          reportDictation({ phase: 'active' })
        }
        speech.onerror = (event) => {
          if (token !== generation.current || event.error === 'aborted') return
          generation.current += 1
          modeRef.current = 'idle'
          speechRef.current = null
          reportDictation({ phase: 'error', message: tError(event.error || 'ended') })
        }
        speech.onend = () => {
          if (token !== generation.current || modeRef.current !== 'speech') return
          try {
            speech.start()
          } catch {
            /* stop reads whatever was captured */
          }
        }
        speechRef.current = speech
        speech.start()
        if (token !== generation.current) {
          try {
            speech.abort()
          } catch {
            /* already stopped */
          }
          speechRef.current = null
          return
        }
        modeRef.current = 'speech'
      } catch {
        if (token !== generation.current) return
        modeRef.current = 'idle'
        reportDictation({ phase: 'error', message: tError('audio-capture') })
      }
    }

    async function stop(): Promise<void> {
      if (modeRef.current === 'idle' || modeRef.current === 'finishing') return
      if (modeRef.current === 'starting') {
        generation.current += 1
        modeRef.current = 'idle'
        reportDictation({ phase: 'error', message: tError('audio-capture') })
        return
      }
      modeRef.current = 'finishing'
      generation.current += 1
      reportDictation({ phase: 'transcribing' })
      try {
        let text = ''
        const capture = captureRef.current
        captureRef.current = null
        const speech = speechRef.current
        speechRef.current = null
        if (capture) {
          const audio = await capture.stop()
          if (audio.audioBase64) {
            const result = await deadline(
              apiPost<{ text?: string }>('/dictation/transcribe', {
                audioBase64: audio.audioBase64,
                sampleRate: 16000,
              }),
              LOCAL_TRANSCRIBE_WAIT_MS,
              () =>
                new ApiError(504, {
                  code: 'dictation_timeout',
                  error: i18n.t('dictation.errors.dictation-timeout'),
                }),
            )
            text = result.text?.trim() ?? ''
          }
        } else if (speech) {
          try {
            speech.stop()
          } catch {
            try {
              speech.abort()
            } catch {
              /* already stopped */
            }
          }
          await new Promise((resolve) => window.setTimeout(resolve, 280))
          text = spokenRef.current.trim()
          spokenRef.current = ''
        }
        if (!text || /^\[?\s*BLANK_AUDIO\s*\]?$/i.test(text)) {
          reportDictation({ phase: 'error', message: tError('no-speech') })
        } else {
          reportDictation({ phase: 'done', text })
        }
      } catch (error) {
        reportDictation({ phase: 'error', message: failure(error) })
      } finally {
        modeRef.current = 'idle'
      }
    }
  }, [i18next.language])

  return null
}
