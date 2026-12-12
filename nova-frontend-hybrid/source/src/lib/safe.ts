/** Coerce unknown API payloads into safe values for rendering. */

export function asArray<T = unknown>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/** Turn log entries (string or `{ time, message }`) into plain display text. */
export function logLineText(entry: unknown): string {
  if (typeof entry === 'string') return entry
  const record = asRecord(entry)
  if (!record) return String(entry ?? '')
  const message = typeof record.message === 'string' ? record.message : ''
  const time = typeof record.time === 'string' ? record.time : ''
  if (message && time) return `${time} ${message}`
  return message || time || JSON.stringify(record)
}

export function displayText(value: unknown, fallback = '—'): string {
  if (value == null) return fallback
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return fallback
}
