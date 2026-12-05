declare global {
  interface Window {
    __NOVA_BUILD_ID__?: string
  }
}

/** Hybrid build label: window inject → Vite env → `dev`. */
export function getNovaBuildId(): string {
  try {
    if (typeof window !== 'undefined') {
      const injected = window.__NOVA_BUILD_ID__
      if (typeof injected === 'string' && injected.trim()) return injected.trim()
    }
  } catch {
    /* ignore */
  }
  try {
    const env = (import.meta as ImportMeta & { env?: Record<string, string> }).env?.VITE_NOVA_BUILD_ID
    if (typeof env === 'string' && env.trim()) return env.trim()
  } catch {
    /* ignore */
  }
  return 'dev'
}
