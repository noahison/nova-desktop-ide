import { electronDelete, electronGet, electronPost, electronUpload, probeDesktopBackend } from '@/services/electron-api'
import { demoHandle, streamDemoAssistant } from '@/services/mock-handlers'
import { getApiMode, type ApiMode } from '@/services/mode'
import { mapApiResponse } from '@/services/normalize'
import {
  onDictationToggle,
  pickDirectoryNative,
  pickModelFileNative,
  reportDictation,
  setDesktopLocale,
  tryOpenAgentsWindow,
  tryWindowControl,
} from '@/services/bridge'
import type { DictationReport, DictationToggle, Locale } from '@/types/nova'

async function mappedGet<T>(mode: ApiMode, path: string): Promise<T> {
  const raw = mode === 'demo' ? await demoHandle('GET', path) : await electronGet(path)
  return mapApiResponse('GET', path, raw) as T
}

async function mappedPost<T>(mode: ApiMode, path: string, body?: unknown): Promise<T> {
  const raw = mode === 'demo' ? await demoHandle('POST', path, body) : await electronPost(path, body)
  return mapApiResponse('POST', path, raw) as T
}

async function mappedDelete<T>(mode: ApiMode, path: string, body?: unknown): Promise<T> {
  const raw = mode === 'demo' ? await demoHandle('DELETE', path, body) : await electronDelete(path, body)
  return mapApiResponse('DELETE', path, raw) as T
}

/**
 * Typed façade used by the UI. Views must not call `window.novaDesktop` / fetch directly.
 * Real chat is request/response JSON (no SSE) — client-side typing is demo-only.
 */
export interface NovaApi {
  mode: ApiMode
  get: <T>(path: string) => Promise<T>
  post: <T>(path: string, body?: unknown) => Promise<T>
  delete: <T>(path: string, body?: unknown) => Promise<T>
  upload: <T>(chatId: string, file: File, mime: string) => Promise<T>
  /** Demo-only progressive typing; real mode returns the full text immediately. */
  streamAssistant: (fullText: string, onChunk: (text: string) => void) => Promise<string>
  pickDirectory: () => Promise<string | null>
  pickModelFile: () => Promise<string | null>
  setLocale: (locale: Locale) => void
  onDictationToggle: (cb: (action: DictationToggle) => void) => () => void
  reportDictation: (payload: DictationReport) => void
  tryWindowControl: (action: 'minimize' | 'maximize' | 'close') => boolean
  tryOpenAgentsWindow: () => boolean
  probe: () => Promise<boolean>
}

function createMockApi(): NovaApi {
  return {
    mode: 'demo',
    get: (path) => mappedGet('demo', path),
    post: (path, body) => mappedPost('demo', path, body),
    delete: (path, body) => mappedDelete('demo', path, body),
    upload: (chatId, file, mime) =>
      demoHandle('POST', `/chats/upload?chatId=${encodeURIComponent(chatId)}`, {
        name: file.name,
        mime,
        size: file.size,
      }),
    streamAssistant: streamDemoAssistant,
    pickDirectory: async () => '/Users/demo/nova-project',
    pickModelFile: async () => '/Users/demo/models/qwen2.5-7b-instruct-q4_k_m.gguf',
    setLocale: () => undefined,
    onDictationToggle: () => () => undefined,
    reportDictation: () => undefined,
    tryWindowControl: () => false,
    tryOpenAgentsWindow: () => false,
    probe: async () => true,
  }
}

function createElectronApi(): NovaApi {
  return {
    mode: 'desktop',
    get: (path) => mappedGet('desktop', path),
    post: (path, body) => mappedPost('desktop', path, body),
    delete: (path, body) => mappedDelete('desktop', path, body),
    upload: electronUpload,
    streamAssistant: async (fullText, onChunk) => {
      onChunk(fullText)
      return fullText
    },
    pickDirectory: pickDirectoryNative,
    pickModelFile: pickModelFileNative,
    setLocale: setDesktopLocale,
    onDictationToggle,
    reportDictation,
    tryWindowControl,
    tryOpenAgentsWindow,
    probe: probeDesktopBackend,
  }
}

let cached: NovaApi | null = null
let cachedMode: ApiMode | null = null

export function getNovaApi(): NovaApi {
  const mode = getApiMode()
  if (!cached || cachedMode !== mode) {
    cached = mode === 'demo' ? createMockApi() : createElectronApi()
    cachedMode = mode
  }
  return cached
}

/** Drop cached client after forceApiMode / connection recovery. */
export function resetNovaApi(): void {
  cached = null
  cachedMode = null
}

export { createMockApi, createElectronApi }
