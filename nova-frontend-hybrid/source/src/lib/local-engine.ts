/**
 * Local inference engine selection (llama.cpp vs Colibri).
 * Contract: internal/colibri-contract.md
 * - GET/POST /config → localEngine: "llama" | "colibri"
 * - GET /inference → localEngine (selection), engine: { missing, message } (sidecar health),
 *   colibri: { available, runtimeMissing?, message?, plan? }
 * Do NOT treat inference.engine as the engine id string.
 */

export type LocalEngine = 'llama' | 'colibri'

export type ColibriFit = 'fits' | 'tiered' | 'streaming' | 'too-large' | 'unknown'

export interface ColibriPlan {
  mode?: string | null
  /** First detected GPU name, if any (contract). */
  gpu?: string | null
  vramGb?: number | null
  ramGb?: number | null
  fit: ColibriFit
  notes?: string[]
}

export interface ColibriInfo {
  available: boolean
  /** Missing runtime pieces, e.g. ["python", "glm.exe"]. */
  runtimeMissing?: string[]
  message?: string | null
  plan?: ColibriPlan | null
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
  // Guard: a bare string/id must not be treated as health.
  return {
    missing: record.missing === true,
    message: asString(record.message),
  }
}

export function normalizeColibriPlan(raw: unknown): ColibriPlan | null {
  const record = asRecord(raw)
  if (!record) return null
  let gpu: string | null = null
  if (typeof record.gpu === 'string') gpu = asString(record.gpu)
  else if (record.gpu === true) gpu = 'GPU'
  else if (record.gpu === false) gpu = null

  return {
    mode: asString(record.mode),
    gpu,
    vramGb: asNumber(record.vramGb),
    ramGb: asNumber(record.ramGb),
    fit: normalizeColibriFit(record.fit),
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
