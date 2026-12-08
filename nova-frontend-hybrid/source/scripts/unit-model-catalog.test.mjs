import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const {
  normalizeCatalogModel,
  normalizeColibriCatalogResponse,
  normalizeModelFitStatus,
  normalizeSizeTier,
  modelMatchesLibraryFilter,
  engineFormatBadgeKey,
  modelFitLabelKey,
  sizeTierLabelKey,
  isModelActionBlocked,
  sortCatalogModels,
  groupColibriByTier,
  llamaModelsToCatalog,
  inferSizeTier,
} = await import('../src/lib/model-catalog.ts')
const { mapApiResponse } = await import('../src/services/normalize.ts')
const {
  resolveModelDownloadStatus,
  smoothSpeedMb,
  formatBinaryGbFromMb,
  isDownloadActivePhase,
  withTimeout,
} = await import('../src/lib/download-progress.ts')

describe('Colibri catalog normalization', () => {
  it('maps contract fields sizeTier / fit / downloadGb defensively', () => {
    const model = normalizeCatalogModel({
      id: 'qwen-moe',
      name: 'Qwen MoE',
      engine: 'colibri',
      format: 'safetensors',
      sizeTier: 'sweet-spot',
      downloadGb: 22,
      fit: 'vram',
      fitReason: 'Läuft im VRAM',
      ramMinGb: 24,
      diskFreeGb: 200,
    })
    assert.equal(model?.engine, 'colibri')
    assert.equal(model?.sizeTier, 'sweet-spot')
    assert.equal(model?.fit, 'vram')
    assert.equal(model?.downloadGb, 22)
    assert.equal(model?.fitReason, 'Läuft im VRAM')
  })

  it('aliases workstation/high-end and legacy fit statuses', () => {
    assert.equal(normalizeSizeTier('high-end'), 'workstation')
    assert.equal(normalizeSizeTier('frontier'), 'ultra')
    assert.equal(normalizeModelFitStatus('tiered'), 'tiered')
    assert.equal(normalizeModelFitStatus('insufficient_storage'), 'not-enough-disk')
    assert.equal(normalizeModelFitStatus('ram_nvme'), 'tiered')
    assert.equal(normalizeModelFitStatus('needs-ram'), 'not-enough-ram')
    assert.equal(inferSizeTier(420), 'ultra')
    assert.equal(inferSizeTier(58), 'workstation')
  })

  it('fills ultra warning and infers sizeTier from downloadGb', () => {
    const model = normalizeCatalogModel(
      {
        id: 'ultra-1',
        downloadGb: 420,
        fit: 'not-enough-disk',
      },
      { defaultEngine: 'colibri' },
    )
    assert.equal(model?.engine, 'colibri')
    assert.equal(model?.sizeTier, 'ultra')
    assert.ok(model?.ultraWarning)
    assert.match(model.ultraWarning, /NVMe/i)
  })

  it('normalizes catalog response source + models', () => {
    const catalog = normalizeColibriCatalogResponse({
      source: 'static-fallback',
      upstreamSha: '3f367b9',
      message: 'python missing',
      models: [
        {
          id: 'a',
          name: 'A',
          engine: 'colibri',
          format: 'fp8',
          sizeTier: 'workstation',
          downloadGb: 50,
          fit: 'tiered',
        },
      ],
    })
    assert.equal(catalog.source, 'static-fallback')
    assert.equal(catalog.upstreamSha, '3f367b9')
    assert.equal(catalog.models[0]?.format, 'fp8')
    assert.equal(catalog.models[0]?.engine, 'colibri')
  })

  it('mapApiResponse routes GET /inference/models/colibri', () => {
    const mapped = mapApiResponse('GET', '/inference/models/colibri', {
      source: 'live',
      upstreamSha: 'abc',
      models: [{ id: 'x', name: 'X', fit: 'vram', downloadGb: 20, sizeTier: 'sweet-spot' }],
    })
    assert.equal(mapped.source, 'live')
    assert.equal(mapped.models[0].engine, 'colibri')
    assert.equal(mapped.models[0].fit, 'vram')
  })
})

describe('library filter + badges + fit', () => {
  const llama = normalizeCatalogModel({
    id: 'gguf-1',
    name: 'GGUF',
    engine: 'llama',
    format: 'gguf',
    sizeGb: 4,
    fit: 'vram',
  })
  const colibri = normalizeCatalogModel({
    id: 'moe-1',
    name: 'MoE',
    engine: 'colibri',
    format: 'qpack',
    sizeTier: 'sweet-spot',
    downloadGb: 20,
    fit: 'not-enough-disk',
    fitReason: 'disk',
  })

  it('filters Alle / Standard / Pro', () => {
    assert.equal(modelMatchesLibraryFilter(llama, 'all'), true)
    assert.equal(modelMatchesLibraryFilter(colibri, 'all'), true)
    assert.equal(modelMatchesLibraryFilter(llama, 'standard'), true)
    assert.equal(modelMatchesLibraryFilter(colibri, 'standard'), false)
    assert.equal(modelMatchesLibraryFilter(llama, 'pro'), false)
    assert.equal(modelMatchesLibraryFilter(colibri, 'pro'), true)
  })

  it('badge + fit label keys', () => {
    assert.equal(engineFormatBadgeKey(llama), 'models.badgeGgufStandard')
    assert.equal(engineFormatBadgeKey(colibri), 'models.badgeColibriMoE')
    assert.equal(modelFitLabelKey('vram'), 'models.fitVram')
    assert.equal(modelFitLabelKey('tiered'), 'models.fitTiered')
    assert.equal(modelFitLabelKey('not-enough-disk'), 'models.fitNotEnoughDisk')
    assert.equal(modelFitLabelKey('not-enough-ram'), 'models.fitNotEnoughRam')
    assert.equal(sizeTierLabelKey('workstation'), 'models.tierWorkstation')
    assert.equal(isModelActionBlocked(colibri), true)
    assert.equal(isModelActionBlocked(llama), false)
  })

  it('sorts and groups Colibri by sizeTier', () => {
    const models = sortCatalogModels([
      normalizeCatalogModel({ id: 'u', engine: 'colibri', downloadGb: 400, fit: 'tiered' }),
      normalizeCatalogModel({ id: 's', engine: 'colibri', downloadGb: 20, fit: 'vram' }),
      normalizeCatalogModel({ id: 'w', engine: 'colibri', downloadGb: 60, fit: 'tiered' }),
      llama,
    ])
    assert.equal(models[0].engine, 'llama')
    const groups = groupColibriByTier(models)
    assert.deepEqual(
      groups.map((g) => g.tier),
      ['sweet-spot', 'workstation', 'ultra'],
    )
  })

  it('llamaModelsToCatalog defaults engine/format', () => {
    const list = llamaModelsToCatalog([
      { id: 'q', name: 'Q', sizeGb: 2.1, quant: 'Q4_K_M', installed: true, compatibility: 'green' },
    ])
    assert.equal(list[0].engine, 'llama')
    assert.equal(list[0].format, 'gguf')
    assert.equal(list[0].downloadGb, 2.1)
    assert.equal(list[0].fit, 'vram')
  })
})

describe('ModelsView markup contract', () => {
  it('wires filters, badges, fit, ultra warning, colibri routes', () => {
    const src = fs.readFileSync(path.join(root, 'src/views/models/ModelsView.tsx'), 'utf8')
    assert.match(src, /library-filter-\$\{item\.id\}/)
    assert.match(src, /filterItems/)
    assert.match(src, /'all'/)
    assert.match(src, /'standard'/)
    assert.match(src, /'pro'/)
    assert.match(src, /model-engine-badge/)
    assert.match(src, /model-fit-status/)
    assert.match(src, /model-ultra-warning/)
    assert.match(src, /\/inference\/models\/colibri/)
    assert.match(src, /\/inference\/models\/colibri\/download/)
    assert.match(src, /\/inference\/models\/colibri\/activate/)
    assert.match(src, /\/inference\/setup/)
    assert.match(src, /colibriSwitchConfirm/)
    assert.match(src, /downloadingProgress/)
    assert.match(src, /retryDownload/)
    assert.match(src, /GB \//)
    assert.match(src, /MB\/s/)
    assert.match(src, /motion-reduce/)
    assert.match(src, /cursor-pointer/)
  })

  it('locales include MoE library strings', () => {
    for (const locale of ['de', 'en']) {
      const json = JSON.parse(
        fs.readFileSync(path.join(root, `src/locales/${locale}/common.json`), 'utf8'),
      )
      assert.equal(typeof json.models.badgeColibriMoE, 'string')
      assert.equal(typeof json.models.filterPro, 'string')
      assert.equal(typeof json.models.fitNotEnoughDisk, 'string')
      assert.equal(typeof json.models.tierUltraHint, 'string')
      assert.match(json.models.badgeGgufStandard, /GGUF/)
    }
  })
})

describe('download status + progress math', () => {
  it('resolves per-model states idle/downloading/cancelling/installed/error', () => {
    assert.equal(resolveModelDownloadStatus({ installed: false, modelId: 'a', activeTargetId: null }), 'idle')
    assert.equal(resolveModelDownloadStatus({ installed: false, modelId: 'a', activeTargetId: 'a' }), 'downloading')
    assert.equal(
      resolveModelDownloadStatus({
        installed: false,
        modelId: 'a',
        activeTargetId: 'a',
        cancellingTargetId: 'a',
      }),
      'cancelling',
    )
    assert.equal(resolveModelDownloadStatus({ installed: true, modelId: 'a', activeTargetId: 'a' }), 'installed')
    assert.equal(resolveModelDownloadStatus({ installed: false, modelId: 'a', activeTargetId: null, previous: 'error' }), 'error')
    assert.equal(
      resolveModelDownloadStatus({
        installed: false,
        modelId: 'a',
        activeTargetId: null,
        previous: 'cancelling',
      }),
      'idle',
    )
  })

  it('treats cancelled as inactive and times out cancel waits', async () => {
    assert.equal(isDownloadActivePhase('downloading'), true)
    assert.equal(isDownloadActivePhase('cancelled'), false)
    assert.equal(isDownloadActivePhase('verifying'), true)
    const timedOut = await withTimeout(new Promise(() => {}), 30)
    assert.equal(timedOut, null)
    const ok = await withTimeout(Promise.resolve(7), 200)
    assert.equal(ok, 7)
  })

  it('formats binary GB and smooths speed', () => {
    assert.equal(formatBinaryGbFromMb(1024), '1,00')
    assert.equal(formatBinaryGbFromMb(512), '0,50')
    const first = smoothSpeedMb(null, 50)
    assert.equal(first, 50)
    const second = smoothSpeedMb(first, 30)
    assert.ok(second < 50 && second > 30)
  })
})
