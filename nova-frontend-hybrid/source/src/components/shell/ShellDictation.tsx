import { useEffect, useRef } from 'react'
import { apiGet, apiPost } from '@/lib/api'
import { onDictationToggle, reportDictation } from '@/lib/electron-bridge'

type Capture = { stop: () => Promise<{ audioBase64: string; sampleRate: number }> }

function publish(phase: 'listening' | 'transcribing' | 'idle' | 'error', text?: string) {
  window.dispatchEvent(new CustomEvent('nova-dictation-phase', { detail: { phase, text } }))
}

/** 16 kHz mono PCM16 from the default microphone. */
async function startPcmCapture(): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const context = new AudioContext({ sampleRate: 16000 })
  const source = context.createMediaStreamSource(stream)
  const processor = context.createScriptProcessor(4096, 1, 1)
  const chunks: Float32Array[] = []
  processor.onaudioprocess = (event) => {
    chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)))
  }
  source.connect(processor)
  processor.connect(context.destination)
  return {
    async stop() {
      processor.disconnect()
      source.disconnect()
      stream.getTracks().forEach((track) => track.stop())
      const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
      const pcm = new Int16Array(length)
      let offset = 0
      for (const chunk of chunks) {
        for (let index = 0; index < chunk.length; index += 1) {
          const sample = Math.max(-1, Math.min(1, chunk[index] ?? 0))
          pcm[offset] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
          offset += 1
        }
      }
      const bytes = new Uint8Array(pcm.buffer)
      let binary = ''
      const block = 0x8000
      for (let index = 0; index < bytes.length; index += block) {
        binary += String.fromCharCode(...bytes.subarray(index, index + block))
      }
      await context.close().catch(() => undefined)
      return { audioBase64: btoa(binary), sampleRate: context.sampleRate || 16000 }
    },
  }
}

/**
 * Global Ctrl+Space listener. Records PCM and posts it to the real
 * `/dictation/transcribe` route. Never reports a canned transcript.
 */
export function ShellDictation() {
  const captureRef = useRef<Capture | null>(null)
  const modeRef = useRef<'idle' | 'listening' | 'finishing'>('idle')

  useEffect(() => {
    return onDictationToggle((action) => {
      if (action === 'start') void begin()
      else void finish()
    })

    async function begin() {
      if (modeRef.current !== 'idle') return
      modeRef.current = 'listening'
      publish('listening')
      reportDictation({ phase: 'listening' })
      try {
        const status = await apiGet<{ local?: { ready?: boolean } }>('/dictation')
        if (status?.local?.ready !== true) {
          modeRef.current = 'idle'
          publish('error')
          reportDictation({ phase: 'error', message: 'whisper-cli ist nicht bereit' })
          return
        }
        captureRef.current = await startPcmCapture()
        reportDictation({ phase: 'active' })
      } catch {
        modeRef.current = 'idle'
        publish('error')
        reportDictation({ phase: 'error', message: 'Mikrofon nicht verfügbar' })
      }
    }

    async function finish() {
      if (modeRef.current !== 'listening') return
      modeRef.current = 'finishing'
      publish('transcribing')
      reportDictation({ phase: 'transcribing' })
      const capture = captureRef.current
      captureRef.current = null
      const paste = localStorage.getItem('nova.dictation.autoPaste') !== '0'
      try {
        const audio = capture ? await capture.stop() : { audioBase64: '', sampleRate: 16000 }
        if (!audio.audioBase64) {
          publish('error')
          reportDictation({ phase: 'error', message: 'Keine Sprache erkannt' })
          return
        }
        const result = await apiPost<{ text?: string }>('/dictation/transcribe', {
          audioBase64: audio.audioBase64,
          sampleRate: 16000,
        })
        const text = result.text?.trim() ?? ''
        if (!text) {
          publish('error')
          reportDictation({ phase: 'error', message: 'Keine Sprache erkannt' })
          return
        }
        publish('idle', text)
        reportDictation(paste ? { phase: 'done', text } : { phase: 'done', text, paste: false })
      } catch {
        publish('error')
        reportDictation({ phase: 'error', message: 'Transkription fehlgeschlagen' })
      } finally {
        modeRef.current = 'idle'
      }
    }
  }, [])

  return null
}
