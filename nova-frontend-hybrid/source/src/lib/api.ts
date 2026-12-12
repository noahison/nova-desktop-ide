/**
 * Compatibility façade — all views call these helpers.
 * Implementation lives in `src/services/*` (NovaApi adapter).
 */
export { ApiError } from '@/services/errors'
export {
  getApiMode,
  isDemoMode,
  forceApiMode,
  clearForcedApiMode,
  BACKEND_GAPS,
  type ApiMode,
  type ConnectionState,
} from '@/services/mode'
export { getNovaApi, resetNovaApi } from '@/services/nova-api'
export { streamDemoAssistant } from '@/services/mock-handlers'
export {
  normalizeCodeTree,
  normalizeInferenceSnapshot,
  normalizePublicConfig,
} from '@/services/normalize'

import { ApiError } from '@/services/errors'
import { getNovaApi, resetNovaApi } from '@/services/nova-api'
import { forceApiMode, isDemoMode } from '@/services/mode'

export function isDemoApi(): boolean {
  return isDemoMode()
}

/** Force demo/mock API (persists to localStorage). */
export function enableDemoApi(): void {
  forceApiMode('demo')
  resetNovaApi()
}

export const apiGet = <T>(path: string) => getNovaApi().get<T>(path)
export const apiPost = <T>(path: string, body?: unknown) => getNovaApi().post<T>(path, body)
export const apiDelete = <T>(path: string, body?: unknown) => getNovaApi().delete<T>(path, body)
export const apiUpload = <T>(chatId: string, file: File, mime: string) =>
  getNovaApi().upload<T>(chatId, file, mime)

/** Human-readable message from ApiError or unknown throwables. */
export function errorMessage(err: unknown, fallback = 'Aktion fehlgeschlagen'): string {
  if (err instanceof ApiError) return err.message || fallback
  if (err instanceof Error && err.message) return err.message
  return fallback
}

/**
 * Run an async API action; never leave an unhandled rejection.
 * Returns null on failure after invoking `onError` (if provided).
 */
export async function runApi<T>(
  action: () => Promise<T>,
  onError?: (message: string, err: unknown) => void,
): Promise<T | null> {
  try {
    return await action()
  } catch (err) {
    onError?.(errorMessage(err), err)
    return null
  }
}
