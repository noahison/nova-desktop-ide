/**
 * Size-aware max translation for the subtle magnet / "gum" hover.
 * Transform-only — callers must not change layout.
 */

export type MagnetSizeClass = 'small' | 'medium'

export type MagnetMaxOffset = {
  maxOffsetX: number
  maxOffsetY: number
  sizeClass: MagnetSizeClass
}

/** Small controls: width < 220px OR height < 56px. */
export function isSmallMagnetTarget(width: number, height: number): boolean {
  return width < 220 || height < 56
}

/**
 * Compute max pointer follow offsets from element bounds.
 * - Small (buttons, tabs, sidebar, toggles): 1.5–2.5 px
 * - Medium cards: ~1% of dimension, capped at 4 px (typically 3–4 px)
 */
export function computeMagnetMaxOffset(width: number, height: number): MagnetMaxOffset {
  const w = Math.max(0, width)
  const h = Math.max(0, height)

  if (isSmallMagnetTarget(w, h)) {
    const shortest = Math.min(w || 0, h || 0)
    const t = clamp((shortest - 24) / 48, 0, 1)
    const max = round2(1.5 + t * 1.0) // 1.5 … 2.5
    return { maxOffsetX: max, maxOffsetY: max, sizeClass: 'small' }
  }

  // Medium+: never more than ~1% of the axis, hard-capped at 4 px.
  const maxOffsetX = round2(Math.min(4, w * 0.01))
  const maxOffsetY = round2(Math.min(4, h * 0.01))
  return { maxOffsetX, maxOffsetY, sizeClass: 'medium' }
}

/** Map normalized pointer (-1…1) to pixel offsets within max bounds. */
export function magnetOffsetFromPointer(
  nx: number,
  ny: number,
  max: MagnetMaxOffset,
): { x: number; y: number } {
  const cx = clamp(nx, -1, 1)
  const cy = clamp(ny, -1, 1)
  return {
    x: round2(cx * max.maxOffsetX),
    y: round2(cy * max.maxOffsetY),
  }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** CSS easing used for leave snap-back. */
export const MAGNET_LEAVE_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'
export const MAGNET_LEAVE_MS = 420
