/**
 * Bridge helpers — thin re-export of `src/services/bridge` + demo-aware pickers via NovaApi.
 * Views should prefer `getNovaApi().pickDirectory()` when possible.
 */
export {
  isDesktopBridgeAvailable,
  getNovaDesktop,
  setDesktopLocale,
  onDictationToggle,
  reportDictation,
  tryWindowControl,
  tryOpenAgentsWindow,
  pickDirectoryNative,
  pickModelFileNative,
} from '@/services/bridge'

import { getNovaApi } from '@/services/nova-api'

export async function pickDirectory(): Promise<string | null> {
  return getNovaApi().pickDirectory()
}

export async function pickModelFile(): Promise<string | null> {
  return getNovaApi().pickModelFile()
}
