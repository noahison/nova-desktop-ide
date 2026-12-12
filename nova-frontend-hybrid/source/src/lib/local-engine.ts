/**
 * Local inference engine selection (llama.cpp vs Colibri).
 * Contract: internal/colibri-contract.md (JustVugg/colibri)
 * - GET/POST /config → localEngine: "llama" | "colibri"
 * - GET /inference → localEngine (selection), engine: { missing, message } (sidecar health),
 *   colibri: { available, runtimeMissing?, message?, plan? }
 * - plan may include hardware, tierMode, estimatedTokPerSec (additive / optional)
 * Do NOT treat inference.engine as the engine id string.
 */

export type LocalEngine = 'llama' | 'colibri'

export type ColibriFit = 'fits' | 'tiered' | 'streaming' | 'too-large' | 'unknown'

export type ColibriTierMode = 'gpu' | 'hybrid' | 'ram' | 'ssd' | 'unavailable' | 'unknown'

export interface ColibriHardware {
  cpu?: string | null
  gpu?: string | null
  gpuBackend?: string | null
  ramGb?: number | null
  ramFreeGb?: number | null
  vramGb?: number | null
  diskFreeGb?: number | null
}

export interface ColibriPlan {
  mode?: string | null
  fit: ColibriFit
  tierMode?: ColibriTierMode | null
  hardware?: ColibriHardware | null
  estimatedTokPerSec?: number | null
  /** Convenience alias of hardware.gpu (legacy / contract). */
  gpu?: string | null
  /** Hot / VRAM budget GB. */
  vramGb?: number | null
  /** RAM budget GB. */
  ramGb?: number | null
  notes?: string[]
}

export interface ColibriInfo {
  available: boolean
  /** Missing runtime pieces, e.g. ["python", "colibri.exe"]. */
  runtimeMissing?: string[]
  message?: string | null
  plan?: ColibriPlan | null
  tier?: 'optional-pro'
  pythonVersion?: string | null
  enginePath?: string | null
}

export interface SidecarEngineHealth {
  missing: boolean
  message: string | null
}

export const LOCAL_ENGINE_DEFAULT: LocalEngine = 'llama'

export function normalizeLocalEngine(raw: unknown, fallback: LocalEngine = LOCAL_ENGINE_DEFAULT): LocalEngine {
  if (raw === 'colibri' || raw === 'llama') return raw
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase()
    if (lower === 'colibri') return 'colibri'
    if (lower === 'llama' || lower === 'llama.cpp' || lower === 'llamacpp') return 'llama'
  }
  return fallback
}

export function normalizeColibriFit(raw: unknown): ColibriFit {
  if (raw === 'fits' || raw === 'tiered' || raw === 'streaming' || raw === 'too-large' || raw === 'unknown') {
    return raw
  }
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase()
    if (lower === 'fit' || lower === 'ok' || lower === 'full') return 'fits'
    if (lower === 'tier' || lower === 'partial') return 'tiered'
    if (lower === 'stream') return 'streaming'
    if (lower === 'too_large' || lower === 'toolarge' || lower === 'oom') return 'too-large'
  }
  return 'unknown'
}

export function normalizeColibriTierMode(raw: unknown): ColibriTierMode | null {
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
    if (lower === 'gpu-full' || lower === 'full-gpu') return 'gpu'
    if (lower === 'hybrid-tiered' || lower === 'tiered') return 'hybrid'
    if (lower === 'cpu' || lower === 'cpu-ram') return 'ram'
    if (lower === 'stream' || lower === 'streaming' || lower === 'nvme') return 'ssd'
    if (lower === 'blocked' || lower === 'none') return 'unavailable'
  }
  return null
}

/** Contract: tierMode → coarse fit badge. */
export function fitFromTierMode(tier: ColibriTierMode | null | undefined): ColibriFit | null {
  switch (tier) {
    case 'gpu':
      return 'fits'
    case 'hybrid':
    case 'ram':
      return 'tiered'
    case 'ssd':
      return 'streaming'
    case 'unavailable':
      return 'too-large'
    case 'unknown':
      return 'unknown'
    default:
      return null
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return null
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function asStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean)
  }
  if (typeof value === 'string' && value.trim()) return [value.trim()]
  if (value === true) return ['runtime']
  return []
}

/** Sidecar health object — never interpret as localEngine id. */
export function normalizeSidecarEngineHealth(raw: unknown): SidecarEngineHealth | null {
  const record = asRecord(raw)
  if (!record) return null
  return {
    missing: record.missing === true,
    message: asString(record.message),
  }
}

export function normalizeColibriHardware(raw: unknown): ColibriHardware | null {
  const record = asRecord(raw)
  if (!record) return null
  const hardware: ColibriHardware = {
    cpu: asString(record.cpu),
    gpu: asString(record.gpu),
    gpuBackend: asString(record.gpuBackend),
    ramGb: asNumber(record.ramGb),
    ramFreeGb: asNumber(record.ramFreeGb),
    vramGb: asNumber(record.vramGb),
    diskFreeGb: asNumber(record.diskFreeGb),
  }
  const hasAny = Object.values(hardware).some((value) => value != null && value !== '')
  return hasAny ? hardware : null
}

export function normalizeColibriPlan(raw: unknown): ColibriPlan | null {
  const record = asRecord(raw)
  if (!record) return null

  const tierMode = normalizeColibriTierMode(record.tierMode)
  const fitFromTier = fitFromTierMode(tierMode)
  const fit =
    record.fit !== undefined && record.fit !== null
      ? normalizeColibriFit(record.fit)
      : (fitFromTier ?? 'unknown')

  let gpu: string | null = null
  if (typeof record.gpu === 'string') gpu = asString(record.gpu)
  else if (record.gpu === true) gpu = 'GPU'
  else if (record.gpu === false) gpu = null

  const hardware = normalizeColibriHardware(record.hardware)
  if (!gpu && hardware?.gpu) gpu = hardware.gpu

  return {
    mode: asString(record.mode),
    fit,
    tierMode,
    hardware,
    estimatedTokPerSec: asNumber(record.estimatedTokPerSec),
    gpu,
    vramGb: asNumber(record.vramGb) ?? hardware?.vramGb ?? null,
    ramGb: asNumber(record.ramGb) ?? hardware?.ramGb ?? null,
    notes: asStringList(record.notes),
  }
}

/** Defensive parse of inference.colibri (older backends may omit fields). */
export function normalizeColibriInfo(raw: unknown): ColibriInfo | null {
  const record = asRecord(raw)
  if (!record) return null
  const runtimeMissing = asStringList(record.runtimeMissing)
  const available =
    typeof record.available === 'boolean' ? record.available : runtimeMissing.length === 0
  return {
    available,
    runtimeMissing: runtimeMissing.length ? runtimeMissing : undefined,
    message: asString(record.message),
    plan: normalizeColibriPlan(record.plan),
    tier: record.tier === 'optional-pro' ? 'optional-pro' : undefined,
    pythonVersion: asString(record.pythonVersion),
    enginePath: asString(record.enginePath),
  }
}

export function isColibriRuntimeMissing(info: ColibriInfo | null | undefined): boolean {
  if (!info) return false
  if (info.available === false) return true
  return Boolean(info.runtimeMissing && info.runtimeMissing.length > 0)
}

/** Prefer config.localEngine; fall back to inference.localEngine (never inference.engine). */
export function resolveActiveLocalEngine(input: {
  configLocalEngine?: unknown
  inferenceLocalEngine?: unknown
}): LocalEngine {
  if (input.configLocalEngine !== undefined && input.configLocalEngine !== null) {
    return normalizeLocalEngine(input.configLocalEngine)
  }
  return normalizeLocalEngine(input.inferenceLocalEngine)
}

export function colibriFitLabelKey(fit: ColibriFit): string {
  switch (fit) {
    case 'fits':
      return 'models.colibriFitFits'
    case 'tiered':
      return 'models.colibriFitTiered'
    case 'streaming':
      return 'models.colibriFitStreaming'
    case 'too-large':
      return 'models.colibriFitTooLarge'
    default:
      return 'models.colibriFitUnknown'
  }
}

export function colibriTierModeLabelKey(tier: ColibriTierMode | null | undefined): string {
  switch (tier) {
    case 'gpu':
      return 'models.colibriTierGpu'
    case 'hybrid':
      return 'models.colibriTierHybrid'
    case 'ram':
      return 'models.colibriTierRam'
    case 'ssd':
      return 'models.colibriTierSsd'
    case 'unavailable':
      return 'models.colibriTierUnavailable'
    default:
      return 'models.colibriTierUnknown'
  }
}

export function formatGb(value: number | null | undefined, digits = 0): string | null {
  if (value == null || !Number.isFinite(value)) return null
  return `${digits > 0 ? value.toFixed(digits) : Math.round(value)} GB`
}
