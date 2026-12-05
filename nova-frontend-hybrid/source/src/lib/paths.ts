/** Middle-truncate long paths for compact UI chrome. */
export function shortenPath(path: string, max = 42): string {
  if (!path || path.length <= max) return path
  const sep = path.includes('\\') ? '\\' : '/'
  const parts = path.split(sep).filter(Boolean)
  if (parts.length <= 2) return `${path.slice(0, 12)}…${path.slice(-12)}`
  const head = parts[0]
  const tail = parts[parts.length - 1]
  const prefix = path.startsWith(sep) ? sep : path.match(/^[A-Za-z]:/)?.[0] ?? ''
  const candidate = `${prefix}${head}${sep}…${sep}${tail}`
  if (candidate.length <= max) return candidate
  return `${tail.slice(0, Math.max(8, max - 1))}…`
}

export function folderName(path: string | null | undefined): string {
  if (!path) return ''
  const cleaned = path.replace(/[\\/]+$/, '')
  const parts = cleaned.split(/[\\/]/)
  return parts[parts.length - 1] || cleaned
}
