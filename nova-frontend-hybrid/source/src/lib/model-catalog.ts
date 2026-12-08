/**
 * Colibri MoE + llama GGUF model library helpers.
 * Aligns with colibri-contract.md (GET /inference/models/colibri).
 * All fields are normalized defensively when missing.
 */

import type { ColibriTierMode, LocalEngine } from '@/types/nova'

export type ModelCatalogEngine = LocalEngine

export type ModelWeightFormat =
  | 'gguf'
  | 'colibri-int4'
  | 'safetensors'
  | 'fp8'
  | 'qpack'
  | 'unknown'

/** Product tier for UI grouping (not plan.tierMode placement). */
export type ColibriSizeTier = 'sweet-spot' | 'workstation' | 'ultra' | 'other'

/** Per-model fit against probed hardware. */
export type ColibriModelFitStatus =
  | 'vram'
  | 'tiered'
  | 'not-enough-disk'
  | 'not-enough-ram'
  | 'unknown'

export type ModelLibraryFilter = 'all' | 'standard' | 'pro'

export type ColibriCatalogSource = 'live' | 'static-fallback'

export interface NormalizedCatalogModel {
  id: string
  name: string
  family?: string | null
  repo?: string | null
  revision?: string | null
  summary?: string | null
  engine: ModelCatalogEngine
  format: ModelWeightFormat
  sizeTier: ColibriSizeTier | null
  /** Download size GB (authoritative when source=live). */
  downloadGb?: number
  sizesEstimated?: boolean
  ramMinGb?: number
  ramGoodGb?: number
  vramHintGb?: number
  diskFreeGb?: number
  fit: ColibriModelFitStatus
  fitReason?: string | null
  estimatedTokPerSec?: number | null
  placementTier?: ColibriTierMode | null
  ultraWarning?: string | null
  installed: boolean
  recommended?: boolean
  /** Legacy llama fields for Standard cards. */
  quant?: string
  suitability: string[]
  compatibility?: string
}

export interface ColibriCatalogResponse {
  source: ColibriCatalogSource
  upstreamSha: string
  message?: string | null
  models: NormalizedCatalogModel[]
}

export interface ColibriActivateResponse {
  ok?: boolean
  id?: string
  localEngine?: LocalEngine
  engineSwitched?: boolean
  message?: string | null
  /** Optional refreshed inference payload when backend returns it. */
  inference?: unknown
  [key: string]: unknown
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function asNumberOrUndef(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

export function normalizeModelEngine(raw: unknown, fallback: ModelCatalogEngine = 'llama'): ModelCatalogEngine {
  if (raw === 'colibri' || raw === 'llama') return raw
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase()
    if (lower === 'colibri' || lower === 'moe' || lower === 'pro') return 'colibri'
    if (lower === 'llama' || lower === 'llama.cpp' || lower === 'gguf' || lower === 'standard') return 'llama'
  }
  return fallback
}

export function normalizeModelFormat(raw: unknown, engine: ModelCatalogEngine): ModelWeightFormat {
  if (
    raw === 'gguf' ||
    raw === 'colibri-int4' ||
    raw === 'safetensors' ||
    raw === 'fp8' ||
    raw === 'qpack' ||
    raw === 'unknown'
  ) {
    return raw
  }
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase().replace(/_/g, '-')
    if (lower.includes('gguf')) return 'gguf'
    if (lower.includes('colibri-int4') || lower.includes('int4')) return 'colibri-int4'
    if (lower.includes('safetensor')) return 'safetensors'
    if (lower.includes('fp8')) return 'fp8'
    if (lower.includes('qpack') || lower.includes('q-pack')) return 'qpack'
  }
  return engine === 'colibri' ? 'safetensors' : 'gguf'
}

export function normalizeSizeTier(raw: unknown): ColibriSizeTier | null {
  if (raw === 'sweet-spot' || raw === 'workstation' || raw === 'ultra' || raw === 'other') return raw
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase().replace(/_/g, '-')
    if (lower === 'sweetspot' || lower === 'sweet-spot' || lower === 'sweet') return 'sweet-spot'
    if (lower === 'workstation' || lower === 'high-end' || lower === 'highend') return 'workstation'
    if (lower === 'ultra' || lower === 'frontier') return 'ultra'
    if (lower === 'other' || lower === 'misc') return 'other'
  }
  return null
}

export function normalizeModelFitStatus(raw: unknown): ColibriModelFitStatus {
  if (
    raw === 'vram' ||
    raw === 'tiered' ||
    raw === 'not-enough-disk' ||
    raw === 'not-enough-ram' ||
    raw === 'unknown'
  ) {
    return raw
  }
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase().replace(/_/g, '-')
    if (lower === 'vram' || lower === 'gpu' || lower === 'fits' || lower === 'runs-in-vram') return 'vram'
    if (
      lower === 'tiered' ||
      lower === 'ram-nvme' ||
      lower === 'ram/nvme' ||
      lower === 'streaming' ||
      lower === 'hybrid' ||
      lower === 'ssd' ||
      lower === 'ram'
    ) {
      return 'tiered'
    }
    if (
      lower === 'not-enough-disk' ||
      lower === 'insufficient-storage' ||
      lower === 'insufficient-disk' ||
      lower === 'needs-disk' ||
      lower === 'no-space' ||
      lower === 'disk'
    ) {
      return 'not-enough-disk'
    }
    if (lower === 'not-enough-ram' || lower === 'insufficient-ram' || lower === 'needs-ram') {
      return 'not-enough-ram'
    }
    if (lower === 'too-large') return 'not-enough-ram'
  }
  return 'unknown'
}

export function normalizePlacementTier(raw: unknown): ColibriTierMode | null {
  if (
    raw === 'gpu' ||
    raw === 'hybrid' ||
    raw === 'ram' ||
    raw === 'ssd' ||
    raw === 'unavailable' ||
    raw === 'unknown'
  ) {
    return raw
  }
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase()
    if (lower === 'gpu' || lower === 'hybrid' || lower === 'ram' || lower === 'ssd') return lower
    if (lower === 'unavailable') return 'unavailable'
  }
  return null
}

/** Infer size tier from download GB when backend omits sizeTier. */
export function inferSizeTier(downloadGb: number | null | undefined): ColibriSizeTier | null {
  if (downloadGb == null || !Number.isFinite(downloadGb)) return null
  if (downloadGb >= 200) return 'ultra'
  if (downloadGb >= 40) return 'workstation'
  if (downloadGb >= 8) return 'sweet-spot'
  return 'other'
}

const DEFAULT_ULTRA_WARNING =
  'Ultra / NVMe-Tiering (benötigt viel RAM & mehrere hundert GB freien NVMe-Speicher, niedrige Token-Rate)'

export function normalizeCatalogModel(
  raw: unknown,
  options?: { defaultEngine?: ModelCatalogEngine },
): NormalizedCatalogModel | null {
  const record = asRecord(raw)
  if (!record) return null
  const id = asString(record.id)
  if (!id) return null

  const engine = normalizeModelEngine(
    record.engine ?? record.localEngine ?? record.backend ?? record.runtime,
    options?.defaultEngine ?? 'llama',
  )
  const format = normalizeModelFormat(
    record.format ?? record.weightFormat ?? record.quantFormat,
    engine,
  )

  const downloadGb =
    asNumberOrUndef(record.downloadGb) ??
    asNumberOrUndef(record.sizeGb) ??
    asNumberOrUndef(record.diskGb)

  let sizeTier = normalizeSizeTier(
    record.sizeTier ?? record.moeClass ?? record.class ?? record.tier,
  )
  if (engine === 'colibri' && !sizeTier) sizeTier = inferSizeTier(downloadGb)

  // Prefer explicit `fit` string; also accept nested hardwareFit.status / legacy aliases.
  let fit = normalizeModelFitStatus(record.fit)
  if (fit === 'unknown') {
    const nested = asRecord(record.hardwareFit) ?? asRecord(record.fitStatus)
    if (nested) {
      fit = normalizeModelFitStatus(nested.status ?? nested.state ?? nested.fit ?? nested.code)
    }
  }
  if (fit === 'unknown' && engine === 'llama') {
    if (record.compatibility === 'green' || record.fits === true) fit = 'vram'
    else if (record.compatibility === 'red' || record.fits === false) fit = 'not-enough-ram'
  }
  if (fit === 'unknown' && engine === 'colibri' && sizeTier === 'ultra') {
    fit = 'tiered'
  }

  const fitReason =
    asString(record.fitReason) ??
    asString(asRecord(record.hardwareFit)?.reason) ??
    asString(record.reason) ??
    asString(record.message) ??
    null

  let ultraWarning = asString(record.ultraWarning)
  if (!ultraWarning && engine === 'colibri' && sizeTier === 'ultra') {
    ultraWarning = DEFAULT_ULTRA_WARNING
  }

  const suitability = Array.isArray(record.suitability)
    ? record.suitability.filter((item): item is string => typeof item === 'string')
    : []

  return {
    id,
    name: asString(record.name) ?? asString(record.label) ?? id,
    family: asString(record.family),
    repo: asString(record.repo),
    revision: asString(record.revision),
    summary: asString(record.summary),
    engine,
    format,
    sizeTier,
    downloadGb,
    sizesEstimated: asBoolean(record.sizesEstimated),
    ramMinGb: asNumberOrUndef(record.ramMinGb) ?? asNumberOrUndef(record.ramGb),
    ramGoodGb: asNumberOrUndef(record.ramGoodGb),
    vramHintGb: asNumberOrUndef(record.vramHintGb) ?? asNumberOrUndef(record.vramGb),
    diskFreeGb: asNumberOrUndef(record.diskFreeGb),
    fit,
    fitReason,
    estimatedTokPerSec: asNumberOrUndef(record.estimatedTokPerSec) ?? null,
    placementTier: normalizePlacementTier(record.placementTier),
    ultraWarning,
    installed: Boolean(record.installed),
    recommended: asBoolean(record.recommended),
    quant: asString(record.quant) ?? undefined,
    suitability,
    compatibility: asString(record.compatibility) ?? undefined,
  }
}

export function normalizeCatalogModels(
  raw: unknown,
  options?: { defaultEngine?: ModelCatalogEngine },
): NormalizedCatalogModel[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => normalizeCatalogModel(item, options))
    .filter((model): model is NormalizedCatalogModel => Boolean(model))
}

export function normalizeColibriCatalogResponse(raw: unknown): ColibriCatalogResponse {
  const record = asRecord(raw)
  const sourceRaw = asString(record?.source)?.toLowerCase()
  const source: ColibriCatalogSource =
    sourceRaw === 'live' || sourceRaw === 'static-fallback' ? sourceRaw : 'static-fallback'
  return {
    source,
    upstreamSha: asString(record?.upstreamSha) ?? asString(record?.upstream_sha) ?? '',
    message: asString(record?.message),
    models: normalizeCatalogModels(record?.models ?? raw, { defaultEngine: 'colibri' }).map((model) => ({
      ...model,
      engine: 'colibri',
    })),
  }
}

export function normalizeColibriActivateResponse(raw: unknown): ColibriActivateResponse {
  const record = asRecord(raw) ?? {}
  return {
    ...record,
    ok: asBoolean(record.ok),
    id: asString(record.id) ?? undefined,
    localEngine: record.localEngine != null ? normalizeModelEngine(record.localEngine) : undefined,
    engineSwitched: Boolean(record.engineSwitched),
    message: asString(record.message),
  }
}

/** Map llama snapshot models into the shared catalog shape. */
export function llamaModelsToCatalog(raw: unknown): NormalizedCatalogModel[] {
  return normalizeCatalogModels(raw, { defaultEngine: 'llama' }).map((model) => ({
    ...model,
    engine: model.engine === 'colibri' ? 'colibri' : 'llama',
    format: model.format === 'unknown' ? 'gguf' : model.format,
    sizeTier: model.sizeTier ?? null,
  }))
}

export function modelMatchesLibraryFilter(
  model: NormalizedCatalogModel,
  filter: ModelLibraryFilter,
): boolean {
  if (filter === 'all') return true
  if (filter === 'standard') return model.engine === 'llama'
  return model.engine === 'colibri'
}

export function engineFormatBadgeKey(model: Pick<NormalizedCatalogModel, 'engine' | 'format'>): string {
  return model.engine === 'colibri' ? 'models.badgeColibriMoE' : 'models.badgeGgufStandard'
}

export function sizeTierLabelKey(sizeTier: ColibriSizeTier | null | undefined): string | null {
  switch (sizeTier) {
    case 'sweet-spot':
      return 'models.tierSweetSpot'
    case 'workstation':
      return 'models.tierWorkstation'
    case 'ultra':
      return 'models.tierUltra'
    case 'other':
      return 'models.tierOther'
    default:
      return null
  }
}

export function sizeTierHintKey(sizeTier: ColibriSizeTier | null | undefined): string | null {
  switch (sizeTier) {
    case 'sweet-spot':
      return 'models.tierSweetSpotHint'
    case 'workstation':
      return 'models.tierWorkstationHint'
    case 'ultra':
      return 'models.tierUltraHint'
    default:
      return null
  }
}

export function modelFitLabelKey(status: ColibriModelFitStatus): string {
  switch (status) {
    case 'vram':
      return 'models.fitVram'
    case 'tiered':
      return 'models.fitTiered'
    case 'not-enough-disk':
      return 'models.fitNotEnoughDisk'
    case 'not-enough-ram':
      return 'models.fitNotEnoughRam'
    default:
      return 'models.fitUnknown'
  }
}

export function isModelActionBlocked(model: NormalizedCatalogModel): boolean {
  return model.fit === 'not-enough-disk'
}

export function sortCatalogModels(models: NormalizedCatalogModel[]): NormalizedCatalogModel[] {
  const tierOrder: Record<string, number> = {
    'sweet-spot': 0,
    workstation: 1,
    ultra: 2,
    other: 3,
  }
  return [...models].sort((a, b) => {
    if (a.engine !== b.engine) return a.engine === 'llama' ? -1 : 1
    if (a.engine === 'colibri') {
      const ca = tierOrder[a.sizeTier ?? ''] ?? 9
      const cb = tierOrder[b.sizeTier ?? ''] ?? 9
      if (ca !== cb) return ca - cb
    }
    return (a.name || a.id).localeCompare(b.name || b.id)
  })
}

export function groupColibriByTier(
  models: NormalizedCatalogModel[],
): { tier: ColibriSizeTier; models: NormalizedCatalogModel[] }[] {
  const order: ColibriSizeTier[] = ['sweet-spot', 'workstation', 'ultra', 'other']
  const map = new Map<ColibriSizeTier, NormalizedCatalogModel[]>()
  for (const tier of order) map.set(tier, [])
  for (const model of models) {
    if (model.engine !== 'colibri') continue
    const tier = model.sizeTier ?? 'other'
    map.get(tier)?.push(model)
  }
  return order
    .map((tier) => ({ tier, models: map.get(tier) ?? [] }))
    .filter((group) => group.models.length > 0)
}

export function formatGb(value: number | null | undefined, digits = 0): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return digits > 0 ? value.toFixed(digits) : String(Math.round(value * 10) / 10)
}
