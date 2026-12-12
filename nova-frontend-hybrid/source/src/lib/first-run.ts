/** One recommended starter: under ~3.2 GB is the fast entry quant, larger files need more RAM or VRAM. */
export function starterModelTier(bytes: number): 'fast' | 'balanced' {
  const boundary = 3.2 * 1024 ** 3
  if (!Number.isFinite(bytes) || bytes <= 0) return 'fast'
  return bytes < boundary ? 'fast' : 'balanced'
}

export function formatGib(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—'
  const gib = bytes / 1024 ** 3
  return `${gib >= 10 ? gib.toFixed(0) : gib.toFixed(1)} GB`
}

/**
 * First launch (setup still prompting) and any local install that is not ready
 * stay on the guided flow. Demo mode and an explicit "later" choice do not.
 */
export function needsHybridFirstRun(input: {
  apiMode?: string | null
  mode?: string | null
  modelPhase?: string | null
  setupPrompt?: boolean
}): boolean {
  if (input.apiMode === 'demo') return false
  if (input.setupPrompt) return true
  return input.mode === 'local' && input.modelPhase !== 'ready'
}
