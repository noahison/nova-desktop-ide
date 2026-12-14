import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, it } from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { createMicrophoneCapture, CaptureStallError } = await import('../src/lib/local-capture.ts')

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
const originalAudioContext = globalThis.AudioContext

function fakeTrack(log) {
  return { stop: () => log.push('track-stopped') }
}

function installAudio({ getUserMedia, closeHangs = false }) {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia } } })
  globalThis.AudioContext = class {
    sampleRate = 16000
    destination = {}
    resume() { return Promise.resolve() }
    close() { return closeHangs ? new Promise(() => {}) : Promise.resolve() }
    createMediaStreamSource() { return { connect() {} } }
    createScriptProcessor() { return { connect() {}, disconnect() {} } }
    createGain() { return { gain: { value: 1 }, connect() {} } }
  }
}

afterEach(() => {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator)
  else delete globalThis.navigator
  globalThis.AudioContext = originalAudioContext
})

describe('local microphone capture', () => {
  it('rejects instead of hanging when the microphone never answers', async () => {
    const log = []
    let resolveLate
    installAudio({ getUserMedia: () => new Promise((resolve) => { resolveLate = resolve }) })
    const capture = createMicrophoneCapture(undefined, { open: 20, close: 20 })
    const started = Date.now()
    await assert.rejects(capture.start(), (error) => error instanceof CaptureStallError && error.stage === 'microphone')
    assert.ok(Date.now() - started < 1000)
    resolveLate({ getTracks: () => [fakeTrack(log)] })
    await new Promise((resolve) => setTimeout(resolve, 10))
    assert.deepEqual(log, ['track-stopped'], 'a late microphone must be released')
  })

  it('finishes stop() even when the audio context never closes', async () => {
    const log = []
    installAudio({ getUserMedia: async () => ({ getTracks: () => [fakeTrack(log)] }), closeHangs: true })
    const capture = createMicrophoneCapture(undefined, { open: 50, close: 20 })
    await capture.start()
    const started = Date.now()
    const audio = await capture.stop()
    assert.ok(Date.now() - started < 1000)
    assert.equal(audio.sampleRate, 16000)
    assert.deepEqual(log, ['track-stopped'])
  })
})

describe('SystemDictation wiring', () => {
  const source = fs.readFileSync(path.join(root, 'src/components/dictation/SystemDictation.tsx'), 'utf8')

  it('never queues stop/cancel behind a start that is still opening the microphone', () => {
    assert.match(source, /void start\(\)\.catch\(unexpected\)/)
    assert.match(source, /modeRef\.current === 'starting'/)
    assert.doesNotMatch(source, /if \(action === 'start'\) return start\(\)/)
  })

  it('bounds the capability probe so the chain cannot stall on /dictation', () => {
    assert.match(source, /STATUS_WAIT_MS/)
  })
})

describe('offline fonts', () => {
  it('does not load fonts from the network', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
    assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/)
    const css = fs.readFileSync(path.join(root, 'src/fonts.css'), 'utf8')
    for (const weight of [400, 500, 600, 700]) assert.match(css, new RegExp(`sora-latin-${weight}-normal\\.woff2`))
    for (const weight of [400, 500]) assert.match(css, new RegExp(`ibm-plex-mono-latin-${weight}-normal\\.woff2`))
    assert.doesNotMatch(css, /https?:/)
  })
})
