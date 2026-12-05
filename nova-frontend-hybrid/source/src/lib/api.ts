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
