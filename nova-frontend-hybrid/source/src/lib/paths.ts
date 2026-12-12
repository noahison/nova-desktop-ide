/** Middle-truncate long paths for compact UI chrome (POSIX + Windows). */
export function shortenPath(path: string, max = 42): string {
  if (!path || path.length <= max) return path
  const sep = path.includes('\\') ? '\\' : '/'
  const parts = path.split(/[\\/]/).filter(Boolean)
  if (parts.length <= 2) return `${path.slice(0, 12)}…${path.slice(-12)}`
  const head = parts[0]
  const tail = parts[parts.length - 1]
  const drive = path.match(/^[A-Za-z]:/)?.[0]
  // Avoid `C:C:\…\tail` when the first segment is already the drive.
  const start = drive && head === drive ? drive : path.startsWith(sep) ? `${sep}${head}` : head
  const candidate = `${start}${sep}…${sep}${tail}`
  if (candidate.length <= max) return candidate
  return `${tail.slice(0, Math.max(8, max - 1))}…`
}

export function folderName(path: string | null | undefined): string {
  if (!path) return ''
  const cleaned = path.replace(/[\\/]+$/, '')
  const parts = cleaned.split(/[\\/]/)
  return parts[parts.length - 1] || cleaned
}
