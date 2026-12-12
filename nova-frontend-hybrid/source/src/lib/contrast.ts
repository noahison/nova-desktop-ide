/** Relative luminance (sRGB) for WCAG contrast checks. */
export function relativeLuminance(hex: string): number {
  const raw = hex.replace('#', '').trim()
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error(`Invalid hex color: ${hex}`)
  const channels = [0, 2, 4].map((i) => {
    const value = Number.parseInt(full.slice(i, i + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
}

/** WCAG contrast ratio between two hex colors. */
export function contrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground)
  const l2 = relativeLuminance(background)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

export const DARK_THEME_COLORS = {
  bg: '#09090b',
  fg: '#fafafa',
  muted: '#c4c4ce',
  mutedStrong: '#e4e4e7',
  meta: '#b0b0ba',
  accentSolid: '#0369a1',
  accentOn: '#ffffff',
} as const

export const LIGHT_THEME_COLORS = {
  bg: '#f4f4f5',
  fg: '#09090b',
  muted: '#3f3f46',
  mutedStrong: '#27272a',
  meta: '#52525b',
  accentSolid: '#0369a1',
  accentOn: '#ffffff',
} as const

export function assertReadableSecondary(
  colors: { bg: string; muted: string; mutedStrong: string; meta: string },
  minRatio = 4.5,
): { muted: number; mutedStrong: number; meta: number } {
  const muted = contrastRatio(colors.muted, colors.bg)
  const mutedStrong = contrastRatio(colors.mutedStrong, colors.bg)
  const meta = contrastRatio(colors.meta, colors.bg)
  if (muted < minRatio) throw new Error(`muted contrast ${muted.toFixed(2)} < ${minRatio}`)
  if (mutedStrong < minRatio) throw new Error(`mutedStrong contrast ${mutedStrong.toFixed(2)} < ${minRatio}`)
  if (meta < minRatio) throw new Error(`meta contrast ${meta.toFixed(2)} < ${minRatio}`)
  return { muted, mutedStrong, meta }
}
