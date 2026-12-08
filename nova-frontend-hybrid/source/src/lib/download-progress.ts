export type ModelDownloadStatus = 'idle' | 'downloading' | 'installed' | 'error'

export function resolveModelDownloadStatus(input: {
  installed: boolean
  modelId: string
  activeTargetId?: string | null
  previous?: ModelDownloadStatus
}): ModelDownloadStatus {
  if (input.installed) return 'installed'
  if (input.activeTargetId && input.activeTargetId === input.modelId) return 'downloading'
  if (input.previous === 'error') return 'error'
  return 'idle'
}

export function smoothSpeedMb(prev: number | null, next: number, alpha = 0.35): number {
  if (!Number.isFinite(next)) return prev ?? 0
  if (prev == null || !Number.isFinite(prev)) return next
  return prev * (1 - alpha) + next * alpha
}

export function formatDeNumber(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return '0'
  return new Intl.NumberFormat('de-DE', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value)
}

export function mbToBinaryGb(valueMb: number | null | undefined): number {
  if (valueMb == null || !Number.isFinite(valueMb)) return 0
  return valueMb / 1024
}

export function formatBinaryGbFromMb(valueMb: number | null | undefined): string {
  return formatDeNumber(mbToBinaryGb(valueMb), 2)
}
