import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

const {
  plannedPhases,
  resolveActivePhase,
  phaseTrail,
  reconcileChatMessages,
  formatPhaseLabel,
  prefersReducedMotion,
} = await import('../src/lib/chat-phases.ts')

const t = (key, opts = {}) => {
  const map = {
    'chat.phase.analyzing': 'Anfrage wird analysiert…',
    'chat.phase.preparingModel': 'Modell wird vorbereitet…',
    'chat.phase.preparingModelNamed': `Modell ${opts.name} wird vorbereitet…`,
    'chat.phase.searchingWeb': 'Durchsuche das Internet nach aktuellen Informationen…',
    'chat.phase.searchingKnowledge': 'Durchsuche Wissen / Smart RAG…',
    'chat.phase.generating': 'Antwort wird generiert…',
  }
  return map[key] ?? key
}

describe('chat phase plan', () => {
  it('includes RAG step only when knowledge is enabled', () => {
    const withRag = plannedPhases(true).map((s) => s.id)
    const withoutRag = plannedPhases(false).map((s) => s.id)
    assert.deepEqual(withRag, ['analyzing', 'preparing_model', 'searching_knowledge', 'generating'])
    assert.deepEqual(withoutRag, ['analyzing', 'preparing_model', 'generating'])
    assert.equal(withoutRag.includes('searching_knowledge'), false)
  })

  it('advances timed phases without lying about RAG', () => {
    assert.equal(resolveActivePhase(0, false, {}), 'analyzing')
    assert.equal(resolveActivePhase(500, false, {}), 'preparing_model')
    assert.equal(resolveActivePhase(2500, false, {}), 'generating')
    assert.equal(resolveActivePhase(1200, true, { ragEnabled: true }), 'searching_knowledge')
    assert.equal(resolveActivePhase(1200, true, { ragEnabled: false }), 'generating')
  })

  it('overrides with pollable inference / index status', () => {
    assert.equal(
      resolveActivePhase(2000, true, {
        ragEnabled: true,
        status: 'starting',
      }),
      'preparing_model',
    )
    assert.equal(
      resolveActivePhase(100, true, {
        ragEnabled: true,
        downloadActive: true,
        modelName: 'qwen',
      }),
      'preparing_model',
    )
    assert.equal(
      resolveActivePhase(100, true, {
        ragEnabled: true,
        indexState: 'indexing',
      }),
      'searching_knowledge',
    )
    // Never claim RAG when disabled, even if index is indexing.
    assert.equal(
      resolveActivePhase(100, false, {
        ragEnabled: false,
        indexState: 'indexing',
      }),
      'analyzing',
    )
  })

  it('builds a labeled trail up to the active phase', () => {
    const trail = phaseTrail(1200, true, { ragEnabled: true, modelName: 'Qwen-7B' }, t)
    assert.equal(trail.at(-1)?.id, 'searching_knowledge')
    assert.match(trail[0].label, /analysiert/)
    assert.match(trail[1].label, /Qwen-7B/)
  })

  it('formats named model preparation', () => {
    assert.equal(
      formatPhaseLabel('preparing_model', t, 'Phi-3'),
      'Modell Phi-3 wird vorbereitet…',
    )
  })
})

describe('optimistic reconciliation', () => {
  it('drops local optimistic user when server echoes the same text', () => {
    const optimistic = { id: 'local-u-1', role: 'user', text: 'Hallo' }
    const server = [
      { id: 'u-1', role: 'user', text: 'Hallo' },
      { id: 'a-1', role: 'assistant', text: 'Hi' },
    ]
    const merged = reconcileChatMessages(server, optimistic)
    assert.equal(merged.length, 2)
    assert.equal(merged.some((m) => m.id === 'local-u-1'), false)
    assert.equal(merged[0].id, 'u-1')
  })

  it('keeps optimistic user when server has not echoed yet', () => {
    const optimistic = { id: 'local-u-2', role: 'user', text: 'Ping' }
    const server = [{ id: 'a-0', role: 'assistant', text: 'Welcome' }]
    const merged = reconcileChatMessages(server, optimistic)
    assert.equal(merged.length, 2)
    assert.equal(merged.at(-1)?.id, 'local-u-2')
  })

  it('avoids duplicate when optimistic id already present on server list', () => {
    const optimistic = { id: 'local-u-3', role: 'user', text: 'X' }
    const server = [optimistic]
    const merged = reconcileChatMessages(server, optimistic)
    assert.equal(merged.length, 1)
  })
})

describe('prefersReducedMotion helper', () => {
  it('returns false without matchMedia', () => {
    const prev = globalThis.window
    globalThis.window = undefined
    assert.equal(prefersReducedMotion(), false)
    globalThis.window = prev
  })
})
