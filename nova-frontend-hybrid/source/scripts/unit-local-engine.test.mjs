import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const {
  normalizeLocalEngine,
  normalizeColibriInfo,
  normalizeColibriPlan,
  normalizeColibriHardware,
  normalizeColibriTierMode,
  normalizeSidecarEngineHealth,
  isColibriRuntimeMissing,
  resolveActiveLocalEngine,
  fitFromTierMode,
  colibriTierModeLabelKey,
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

  it('parses additive hardware, tierMode, estimatedTokPerSec defensively', () => {
    const plan = normalizeColibriPlan({
      mode: 'balanced',
      tierMode: 'hybrid',
      estimatedTokPerSec: '27.4',
      hardware: {
        cpu: 'Ryzen 7',
        gpu: 'RTX 3060',
        gpuBackend: 'vulkan',
        ramGb: 32,
        ramFreeGb: 14.2,
        vramGb: 12,
        diskFreeGb: 200,
      },
      notes: ['warm RAM'],
    })
    assert.equal(plan?.tierMode, 'hybrid')
    assert.equal(plan?.fit, 'tiered') // derived from tierMode when fit omitted
    assert.equal(plan?.estimatedTokPerSec, 27.4)
    assert.equal(plan?.hardware?.cpu, 'Ryzen 7')
    assert.equal(plan?.hardware?.gpuBackend, 'vulkan')
    assert.equal(plan?.gpu, 'RTX 3060') // aliased from hardware.gpu
    assert.equal(plan?.vramGb, 12)
    assert.equal(normalizeColibriHardware(null), null)
    assert.equal(normalizeColibriTierMode('ssd'), 'ssd')
    assert.equal(fitFromTierMode('gpu'), 'fits')
    assert.equal(fitFromTierMode('ssd'), 'streaming')
    assert.equal(fitFromTierMode('unavailable'), 'too-large')
    assert.match(colibriTierModeLabelKey('hybrid'), /colibriTierHybrid/)
  })

  it('keeps explicit fit when provided alongside tierMode', () => {
    const plan = normalizeColibriPlan({ fit: 'too-large', tierMode: 'ssd' })
    assert.equal(plan?.fit, 'too-large')
    assert.equal(plan?.tierMode, 'ssd')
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

describe('ColibriStatusPanel markup contract', () => {
  it('renders hardware summary, tier mode, fit, and tok/s fields', () => {
    const source = fs.readFileSync(
      path.join(root, 'src/components/models/ColibriStatusPanel.tsx'),
      'utf8',
    )
    assert.match(source, /colibri-hardware-summary/)
    assert.match(source, /colibri-tier-mode/)
    assert.match(source, /colibri-fit-badge/)
    assert.match(source, /colibri-tok-per-sec/)
    assert.match(source, /colibriTierModeLabelKey/)
    assert.match(source, /estimatedTokPerSec/)
    assert.match(source, /plan\.hardware/)
  })

  it('LocalEngineSwitcher is shared by Models and Settings', () => {
    const models = fs.readFileSync(path.join(root, 'src/views/models/ModelsView.tsx'), 'utf8')
    const settings = fs.readFileSync(path.join(root, 'src/views/settings/SettingsView.tsx'), 'utf8')
    assert.match(models, /LocalEngineSwitcher/)
    assert.match(settings, /LocalEngineSwitcher/)
  })
})
