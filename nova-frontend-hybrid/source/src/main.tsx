import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@/lib/i18n'
import '@/fonts.css'
import '@/index.css'
import App from '@/App.tsx'
import { ErrorBoundary, installGlobalErrorHandlers } from '@/components/ErrorBoundary'

installGlobalErrorHandlers()

const rootEl = document.getElementById('root')
if (!rootEl) {
  throw new Error('Missing #root mount node')
}

// Signal to the inline boot watchdog that the bundle executed.
try {
  ;(window as Window & { __NOVA_BUNDLE_LOADED__?: boolean }).__NOVA_BUNDLE_LOADED__ = true
  document.documentElement.dataset.novaBoot = 'bundle'
  const boot = document.getElementById('nova-boot-fallback')
  if (boot) boot.setAttribute('hidden', '')
} catch {
  /* ignore */
}

createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
