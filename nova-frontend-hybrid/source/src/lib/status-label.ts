const STATUS_MAP: Record<string, string> = {
  running: 'status.running',
  done: 'status.done',
  completed: 'status.done',
  failed: 'status.failed',
  error: 'status.failed',
  stopped: 'status.stopped',
  idle: 'status.idle',
  ready: 'status.ready',
  ok: 'status.ok',
  exhausted: 'status.exhausted',
  warning: 'status.warning',
}

/** Map English/system status tokens to i18n keys when known. */
export function statusI18nKey(raw: string | null | undefined): string | null {
  if (!raw) return null
  const key = STATUS_MAP[raw.trim().toLowerCase()]
  return key ?? null
}
