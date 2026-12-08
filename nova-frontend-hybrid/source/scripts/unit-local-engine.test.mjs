import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

const {
  normalizeLocalEngine,
  normalizeColibriInfo,
  normalizeColibriPlan,
  normalizeSidecarEngineHealth,
  isColibriRuntimeMissing,
  resolveActiveLocalEngine,
} = await import('../src/lib/local-engine.ts')
const { normalizeInferenceSnapshot, normalizePublicConfig } = await import('../src/services/normalize.ts')

describe('localEngine normalization', () => {
  it('defaults unknown values to llama', () => {
    assert.equal(normalizeLocalEngine(undefined), 'llama')
    assert.equal(normalizeLocalEngine('Llama.cpp'), 'llama')
    assert.equal(normalizeLocalEngine('colibri'), 'colibri')
  })

  it('resolveActiveLocalEngine prefers config over inference', () => {
    assert.equal(
      resolveActiveLocalEngine({ configLocalEngine: 'colibri', inferenceLocalEngine: 'llama' }),
      'colibri',
    )
    assert.equal(resolveActiveLocalEngine({ inferenceLocalEngine: 'colibri' }), 'colibri')
  })
})

describe('colibri status normalization', () => {
  it('parses runtimeMissing as string list and plan notes/gpu as contract shapes', () => {
    const info = normalizeColibriInfo({
      available: false,
      runtimeMissing: ['python', 'glm.exe'],
      message: 'Colibri-Laufzeit fehlt: Python nicht gefunden.',
      plan: {
        mode: 'unavailable',
        gpu: 'RTX 3060',
        vramGb: 8,
        ramGb: 32,
        fit: 'too-large',
        notes: ['Binary fehlt'],
      },
    })
    assert.equal(info?.available, false)
    assert.deepEqual(info?.runtimeMissing, ['python', 'glm.exe'])
    assert.equal(info?.plan?.gpu, 'RTX 3060')
    assert.deepEqual(info?.plan?.notes, ['Binary fehlt'])
    assert.equal(isColibriRuntimeMissing(info), true)
  })

  it('treats boolean gpu legacy as GPU label and string notes as list', () => {
    const plan = normalizeColibriPlan({ mode: 'balanced', gpu: true, fit: 'tiered', notes: 'hint' })
    assert.equal(plan?.gpu, 'GPU')
    assert.deepEqual(plan?.notes, ['hint'])
  })

  it('sidecar health is not a localEngine id', () => {
    const health = normalizeSidecarEngineHealth({ missing: true, message: 'binary gone' })
    assert.equal(health?.missing, true)
    assert.equal(normalizeSidecarEngineHealth('colibri'), null)
  })
})

describe('inference adapter localEngine vs engine health', () => {
  it('desktop snapshot: engine object stays health; selection is localEngine', () => {
    const snap = normalizeInferenceSnapshot({
      mode: 'local',
      localEngine: 'colibri',
      engine: { missing: false, message: 'ok' },
      runtime: { phase: 'ready' },
      gpu: { preference: 'auto' },
      model: { id: 'm1', label: 'M1', phase: 'ready', bytes: 0, received: 0 },
      models: [{ id: 'm1', label: 'M1', bytes: 0, recommended: true }],
      hardware: { arch: 'x64' },
      colibri: {
        available: true,
        message: 'bereit',
        plan: { mode: 'balanced', fit: 'fits', vramGb: 6, ramGb: 16, gpu: 'Demo GPU' },
      },
    })
    assert.equal(snap.localEngine, 'colibri')
    assert.equal(snap.engineMissing, false)
    assert.equal(snap.colibri?.plan?.fit, 'fits')
    // Must not leak selection into a string engine field
    assert.notEqual(snap.localEngine, undefined)
    assert.equal('engine' in snap && typeof snap.engine === 'string', false)
  })

  it('demo snapshot: never reads string engine as selection', () => {
    const snap = normalizeInferenceSnapshot({
      mode: 'local',
      status: 'ready',
      model: 'qwen',
      hardware: 'CPU',
      localEngine: 'llama',
      // Poison: a mistaken string engine must not become localEngine
      engine: 'colibri',
      models: [{ id: 'qwen', name: 'Qwen', installed: true }],
      colibri: { available: true, plan: { mode: 'quality', fit: 'fits' } },
    })
    assert.equal(snap.localEngine, 'llama')
    assert.equal(snap.engineMissing, false)
  })

  it('public config always exposes localEngine', () => {
    const cfg = normalizePublicConfig({
      hasApiKey: false,
      maskedApiKey: '',
      keySource: 'none',
      secureStorageAvailable: false,
      model: 'x',
      baseURL: '',
      dailyLimitUsd: 1,
      inputPriceUsdPerMillion: 0,
      outputPriceUsdPerMillion: 0,
      allowUnknownModelPrices: true,
      monthlyLimitUsd: 5,
      secretStorage: 'none',
      localEngine: 'colibri',
    })
    assert.equal(cfg.localEngine, 'colibri')
    assert.equal(normalizePublicConfig({}).localEngine, 'llama')
  })
})
