export type ModelDownloadStatus = 'idle' | 'downloading' | 'cancelling' | 'installed' | 'error'

export function resolveModelDownloadStatus(input: {
  installed: boolean
  modelId: string
  activeTargetId?: string | null
  cancellingTargetId?: string | null
  previous?: ModelDownloadStatus
}): ModelDownloadStatus {
  if (input.installed) return 'installed'
  if (input.cancellingTargetId && input.cancellingTargetId === input.modelId) return 'cancelling'
  if (input.activeTargetId && input.activeTargetId === input.modelId) return 'downloading'
  if (input.previous === 'error') return 'error'
  if (input.previous === 'cancelling') return 'idle'
  return 'idle'
}

/** True while bytes are still moving (not cancel/terminal). */
export function isDownloadActivePhase(phase: string | null | undefined): boolean {
  return phase === 'downloading' || phase === 'verifying'
}

export function isTerminalDownloadPhase(phase: string | null | undefined): boolean {
  return phase === 'cancelled' || phase === 'failed' || phase === 'ready' || phase === 'missing' || phase === 'paused' || phase === 'idle'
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

/** Race a promise against a timeout; resolves with null on timeout. */
export async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise.then((value) => value),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
