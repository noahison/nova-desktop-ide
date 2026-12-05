/** Normalize inference snapshot fields that are objects on the real desktop API. */
export function modelLabelOf(model: unknown, fallback = '—'): string {
  if (typeof model === 'string' && model.trim()) return model
  if (model && typeof model === 'object') {
    const record = model as { label?: unknown; id?: unknown; name?: unknown }
    for (const key of ['label', 'name', 'id'] as const) {
      const value = record[key]
      if (typeof value === 'string' && value.trim()) return value
    }
  }
  return fallback
}

export function modelIdOf(model: unknown): string {
  if (typeof model === 'string' && model.trim()) return model
  if (model && typeof model === 'object') {
    const id = (model as { id?: unknown }).id
    if (typeof id === 'string' && id.trim()) return id
  }
  return ''
}

export function hardwareLabelOf(hardware: unknown, fallback = 'CPU'): string {
  if (typeof hardware === 'string' && hardware.trim()) return hardware
  if (hardware && typeof hardware === 'object') {
    const record = hardware as { backend?: unknown; gpu?: unknown; label?: unknown; name?: unknown }
    for (const key of ['backend', 'gpu', 'label', 'name'] as const) {
      const value = record[key]
      if (typeof value === 'string' && value.trim()) return value
    }
    if ('vramBytes' in record && record.vramBytes) return 'GPU'
    if ('avx2' in record) return 'CPU'
  }
  return fallback
}
