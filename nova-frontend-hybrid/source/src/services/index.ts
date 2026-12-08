export { ApiError } from '@/services/errors'
export {
  getApiMode,
  isDemoMode,
  shouldUseDemoMode,
  forceApiMode,
  clearForcedApiMode,
  resolveApiMode,
  hasDesktopSessionPath,
  extractSessionToken,
  canUseNativeDialogs,
  BACKEND_GAPS,
  type ApiMode,
  type ConnectionState,
  type BackendGap,
} from '@/services/mode'
export { getNovaApi, resetNovaApi, type NovaApi } from '@/services/nova-api'
export { streamDemoAssistant } from '@/services/mock-handlers'
export {
  mapApiResponse,
  normalizeCodeTree,
  normalizeInferenceSnapshot,
  normalizePublicConfig,
} from '@/services/normalize'
