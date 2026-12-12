/**
 * Map real desktop REST payloads onto the UI-facing shapes used by views.
 * Demo mock handlers already emit UI shapes; those pass through unchanged.
 */
import {
  isColibriRuntimeMissing,
  normalizeColibriInfo,
  normalizeLocalEngine,
  normalizeSidecarEngineHealth,
} from '@/lib/local-engine'
import { normalizeColibriCatalogResponse } from '@/lib/model-catalog'
import type { FileNode, InferenceModel, InferenceSnapshot, PublicConfig } from '@/types/nova'

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : null
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

/** Backend ProjectNode → UI FileNode (kind/dir → type/directory). */
export function normalizeProjectNode(raw: unknown): FileNode | null {
  const node = asRecord(raw)
  if (!node) return null
  const name = asString(node.name)
  const pathValue = asString(node.path)
  if (!name || pathValue === undefined) return null

  const kind = asString(node.kind) ?? asString(node.type)
  const isDir = kind === 'dir' || kind === 'directory'
  const childRaw = Array.isArray(node.children) ? node.children : []
  const children = childRaw.map(normalizeProjectNode).filter((child): child is FileNode => Boolean(child))

  return {
    name,
    path: pathValue.replace(/\\/g, '/'),
    type: isDir ? 'directory' : 'file',
    ...(isDir ? { children } : children.length ? { children } : {}),
  }
}

/** GET /code/tree → FileNode[] (accepts `{ nodes }` or a bare array). */
export function normalizeCodeTree(raw: unknown): FileNode[] {
  if (Array.isArray(raw)) {
    return raw.map(normalizeProjectNode).filter((node): node is FileNode => Boolean(node))
  }
  const record = asRecord(raw)
  const nodes = record && Array.isArray(record.nodes) ? record.nodes : []
  return nodes.map(normalizeProjectNode).filter((node): node is FileNode => Boolean(node))
}

function normalizeDemoInference(raw: UnknownRecord): InferenceSnapshot {
  const models = Array.isArray(raw.models)
    ? (raw.models as InferenceModel[]).map((model) => ({
        ...model,
        installed: Boolean(model.installed),
        name: model.name ?? model.id,
      }))
    : []
  const download = asRecord(raw.download)
  const activity = asRecord(raw.activity)
  // Selection is localEngine only — never read string `engine` as the id.
  const localEngine = normalizeLocalEngine(raw.localEngine)
  const sidecar = normalizeSidecarEngineHealth(raw.engine)
  const colibri = normalizeColibriInfo(raw.colibri)
  return {
    ...raw,
    mode: raw.mode === 'byok' ? 'byok' : 'local',
    status: asString(raw.status) ?? 'stopped',
    model: (asString(raw.model) as string | null | undefined) ?? null,
    port: (asNumber(raw.port) as number | null | undefined) ?? null,
    hardware: asString(raw.hardware) ?? 'CPU',
    localEngine,
    colibri,
    engineMissing: sidecar?.missing === true,
    engineMessage: sidecar?.message ?? null,
    gpuPreference:
      raw.gpuPreference === 'gpu' || raw.gpuPreference === 'off' || raw.gpuPreference === 'auto'
        ? raw.gpuPreference
        : 'auto',
    download: download
      ? {
          active: Boolean(download.active),
          percent: asNumber(download.percent) ?? 0,
          downloadedMb: asNumber(download.downloadedMb) ?? 0,
          totalMb: asNumber(download.totalMb) ?? 0,
          speedMBs: asNumber(download.speedMBs) ?? 0,
          targetId: asString(download.targetId),
        }
      : undefined,
    activity: activity
      ? {
          phase:
            activity.phase === 'web_search' || activity.phase === 'generating' || activity.phase === 'idle'
              ? activity.phase
              : null,
          detail: asString(activity.detail) ?? null,
          webResults: asNumber(activity.webResults) ?? null,
        }
      : null,
    models,
  }
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0)
}

function hardwareProfile(hardware: unknown) {
  const record = asRecord(hardware)
  if (!record) return null
  const ramBytes = asNumber(record.ramBytes)
  if (ramBytes === undefined) return null
  const backend =
    asString(record.gpuBackend) ??
    (record.cuda === true ? 'cuda' : record.metal === true ? 'metal' : 'none')
  return {
    gpuName: asString(record.gpuName) ?? null,
    backend,
    vramBytes: asNumber(record.vramBytes) ?? null,
    ramBytes,
    freeDiskBytes: asNumber(record.freeDiskBytes) ?? 0,
    cpuCores: asNumber(record.cpuCores) ?? 0,
    arch: asString(record.arch) ?? '',
  }
}

function runtimeHealth(raw: unknown) {
  const record = asRecord(raw)
  if (!record) return null
  return {
    ok: record.ok === true,
    binaryOk: record.binaryOk === true,
    portFree: record.portFree === true,
    fragmentsOk: record.fragmentsOk !== false,
    binaryDetail: asString(record.binaryDetail) ?? null,
    portDetail: asString(record.portDetail) ?? null,
    fragments: stringList(record.fragments),
    resumable: stringList(record.resumable),
  }
}

function hardwareLabel(hardware: unknown): string {
  const record = asRecord(hardware)
  if (!record) return typeof hardware === 'string' ? hardware : 'CPU'
  const gpuName = asString(record.gpuName)
  if (gpuName) return gpuName
  if (record.cuda === true) return 'CUDA'
  if (record.metal === true) return 'Metal'
  const arch = asString(record.arch)
  return arch ? `CPU (${arch})` : 'CPU'
}

/** Real InferenceSnapshot (desktop) → UI InferenceSnapshot. */
function normalizeDesktopInference(raw: UnknownRecord): InferenceSnapshot {
  const gpu = asRecord(raw.gpu)
  const preference =
    gpu?.preference === 'gpu' || gpu?.preference === 'off' || gpu?.preference === 'auto'
      ? gpu.preference
      : 'auto'
  const selected = asRecord(raw.model)
  const runtime = asRecord(raw.runtime)
  const engine = asRecord(raw.engine)
  const byok = asRecord(raw.byok)

  const phase = asString(selected?.phase)
  const bytes = asNumber(selected?.bytes) ?? 0
  const received = asNumber(selected?.received) ?? 0
  const speed = asRecord(selected?.speed)
  // cancelled/paused/failed are terminal for the progress bar — never keep active=true.
  const downloading = phase === 'downloading' || phase === 'verifying'
  const percent = bytes > 0 ? Math.min(100, Math.round((received / bytes) * 100)) : downloading ? 1 : 0

  const selectedId = asString(selected?.id) ?? null
  const selectedReady = phase === 'ready'

  const catalog = Array.isArray(raw.models) ? raw.models : []
  const models: InferenceModel[] = catalog.map((entry) => {
    const item = asRecord(entry) ?? {}
    const id = asString(item.id) ?? 'unknown'
    const label = asString(item.label) ?? asString(item.name) ?? id
    const sizeBytes = asNumber(item.bytes) ?? 0
    const installed = selectedId === id && selectedReady
    return {
      id,
      name: label,
      bytes: sizeBytes || undefined,
      sizeGb: sizeBytes ? Math.round((sizeBytes / (1024 ** 3)) * 10) / 10 : undefined,
      installed,
      recommended: Boolean(item.recommended),
      fits: asBoolean(item.fits),
      compatibility: item.fits === false ? 'red' : item.recommended ? 'green' : 'yellow',
      suitability: item.recommended ? ['Empfohlen'] : item.fits === false ? ['Passt nicht'] : [],
    }
  })

  // Ensure the active selection appears even if absent from options list.
  if (selectedId && !models.some((model) => model.id === selectedId)) {
    models.unshift({
      id: selectedId,
      name: asString(selected?.label) ?? selectedId,
      sizeGb: bytes ? Math.round((bytes / (1024 ** 3)) * 10) / 10 : undefined,
      installed: selectedReady,
      compatibility: selectedReady ? 'green' : 'yellow',
      suitability: [],
    })
  }

  const runtimePhase = asString(runtime?.phase) ?? 'stopped'
  const status =
    engine?.missing === true
      ? 'missing_binary'
      : downloading
        ? phase === 'verifying'
          ? 'verifying'
          : 'downloading'
        : phase === 'failed'
          ? 'failed'
          : phase === 'cancelled'
            ? 'cancelled'
            : phase === 'paused'
              ? 'paused'
              : runtimePhase === 'ready'
                ? 'ready'
                : runtimePhase

  const speedMBs =
    asNumber(speed?.megabytesPerSecond) ??
    asNumber(speed?.mbs) ??
    (asNumber(speed?.bytesPerSecond) !== undefined
      ? Math.round(((asNumber(speed?.bytesPerSecond) ?? 0) / (1024 * 1024)) * 10) / 10
      : 0)

  // localEngine = selection; engine = { missing, message } sidecar health only.
  const localEngine = normalizeLocalEngine(raw.localEngine)
  const colibri = normalizeColibriInfo(raw.colibri)
  const sidecarMissing = engine?.missing === true
  const sidecarMessage = asString(engine?.message) ?? null

  return {
    mode: raw.mode === 'byok' ? 'byok' : 'local',
    status,
    model: selectedId,
    modelLabel: asString(selected?.label),
    port: null,
    hardware: hardwareLabel(raw.hardware),
    hardwareProfile: hardwareProfile(raw.hardware),
    runtimeHealth: runtimeHealth(raw.runtimeHealth),
    selectionReason: asString(raw.selectionReason) ?? null,
    localEngine,
    colibri,
    gpuPreference: preference,
    download: {
      active: downloading,
      percent,
      downloadedMb: Math.round(received / (1024 * 1024)),
      totalMb: Math.round(bytes / (1024 * 1024)),
      speedMBs,
      targetId: selectedId ?? undefined,
      phase,
      error: asString(selected?.error) ?? null,
    },
    models,
    runtimePhase,
    engineMissing: sidecarMissing,
    engineMessage: sidecarMessage ?? (isColibriRuntimeMissing(colibri) ? colibri?.message ?? null : null),
    modelPhase: phase ?? null,
    activity: (() => {
      const activity = asRecord(raw.activity)
      if (!activity) return null
      return {
        phase:
          activity.phase === 'web_search' || activity.phase === 'generating' || activity.phase === 'idle'
            ? activity.phase
            : null,
        detail: asString(activity.detail) ?? null,
        webResults: asNumber(activity.webResults) ?? null,
      }
    })(),
    byok: byok
      ? {
          provider: asString(byok.provider) ?? null,
          hasKey: Boolean(byok.hasKey),
          baseURL: asString(byok.baseURL) ?? '',
          model: asString(byok.model) ?? '',
        }
      : undefined,
    switchable: asBoolean(raw.switchable),
    setup: asRecord(raw.setup) ?? undefined,
  }
}

export function normalizeInferenceSnapshot(raw: unknown): InferenceSnapshot {
  const record = asRecord(raw)
  if (!record) {
    return {
      mode: 'local',
      status: 'stopped',
      model: null,
      models: [],
      gpuPreference: 'auto',
    }
  }

  // Demo / already-normalized: models entries carry `installed` or download block is flat.
  const sample = Array.isArray(record.models) ? asRecord(record.models[0]) : null
  const looksDemo =
    Boolean(sample && ('installed' in sample || 'name' in sample || 'quant' in sample)) &&
    !('runtime' in record && 'gpu' in record && asRecord(record.gpu)?.preference !== undefined)

  if (looksDemo || (!('runtime' in record) && typeof record.model === 'string')) {
    return normalizeDemoInference(record)
  }
  if ('runtime' in record || 'gpu' in record || asRecord(record.model)?.phase) {
    return normalizeDesktopInference(record)
  }
  return normalizeDemoInference(record)
}

/** Paths that return an InferenceSnapshot and should be normalized. */
const INFERENCE_SNAPSHOT_PATHS = new Set([
  '/inference',
  '/inference/setup',
  '/inference/setup-choice',
  '/inference/mode',
  '/inference/gpu',
  '/inference/model',
  '/inference/byok',
  '/inference/models/import',
  '/inference/models/colibri/download',
  '/inference/models/colibri/activate',
])

function normalizeLogs(raw: unknown): unknown[] {
  if (!Array.isArray(raw)) return []
  return raw.map((entry) => {
    if (typeof entry === 'string') return entry
    if (entry && typeof entry === 'object') return entry
    return String(entry ?? '')
  })
}

function ensureArray(raw: unknown): unknown[] {
  return Array.isArray(raw) ? raw : []
}

/** Defensive PublicConfig normalize (adds localEngine default). */
export function normalizePublicConfig(raw: unknown): PublicConfig {
  const record = asRecord(raw) ?? {}
  return {
    hasApiKey: Boolean(record.hasApiKey),
    maskedApiKey: asString(record.maskedApiKey) ?? '',
    keySource:
      record.keySource === 'safeStorage' || record.keySource === 'environment' || record.keySource === 'none'
        ? record.keySource
        : 'none',
    secureStorageAvailable: Boolean(record.secureStorageAvailable),
    model: asString(record.model) ?? '',
    baseURL: asString(record.baseURL) ?? '',
    dailyLimitUsd: asNumber(record.dailyLimitUsd) ?? 0,
    inputPriceUsdPerMillion: asNumber(record.inputPriceUsdPerMillion) ?? 0,
    outputPriceUsdPerMillion: asNumber(record.outputPriceUsdPerMillion) ?? 0,
    allowUnknownModelPrices: Boolean(record.allowUnknownModelPrices),
    monthlyLimitUsd: asNumber(record.monthlyLimitUsd) ?? 0,
    secretStorage: asString(record.secretStorage) ?? '',
    localEngine: normalizeLocalEngine(record.localEngine),
  }
}

export function mapApiResponse(method: string, path: string, raw: unknown): unknown {
  const clean = path.split('?')[0] ?? path
  if (method === 'GET' && clean === '/code/tree') return normalizeCodeTree(raw)
  if (method === 'GET' && clean === '/logs') return normalizeLogs(raw)
  if (method === 'GET' && (clean === '/agents' || clean === '/documents' || clean === '/tasks' || clean === '/chats' || clean === '/audit')) {
    return ensureArray(raw)
  }
  if ((method === 'GET' || method === 'POST') && clean === '/config') {
    return normalizePublicConfig(raw)
  }
  if (method === 'GET' && clean === '/inference/models/colibri') {
    return normalizeColibriCatalogResponse(raw)
  }
  if (
    method === 'POST' &&
    (clean === '/inference/models/colibri/download' || clean === '/inference/models/colibri/activate')
  ) {
    const record = asRecord(raw)
    const snapRaw = asRecord(record?.snapshot) ?? record
    const snapshot = normalizeInferenceSnapshot(snapRaw)
    return {
      ...snapshot,
      engineSwitched: Boolean(record?.engineSwitched),
      message: asString(record?.message) ?? undefined,
      ok: asBoolean(record?.ok),
      id: asString(record?.id),
      localEngine: normalizeLocalEngine(record?.localEngine ?? snapshot.localEngine),
    }
  }
  if (INFERENCE_SNAPSHOT_PATHS.has(clean) && (method === 'GET' || method === 'POST')) {
    const snapshot = normalizeInferenceSnapshot(raw)
    // Preserve activate/download extras from the contract (engineSwitched, message).
    const record = asRecord(raw)
    if (record && (clean.endsWith('/colibri/download') || clean.endsWith('/colibri/activate'))) {
      return {
        ...snapshot,
        engineSwitched: Boolean(record.engineSwitched),
        message: asString(record.message) ?? undefined,
        ok: asBoolean(record.ok),
        id: asString(record.id),
        localEngine: normalizeLocalEngine(record.localEngine ?? snapshot.localEngine),
      }
    }
    return snapshot
  }
  return raw
}
