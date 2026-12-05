import { Component, type ErrorInfo, type ReactNode } from 'react'
import { forceApiMode, resetNovaApi } from '@/lib/api'
import { getNovaBuildId } from '@/lib/build-id'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
  info: string | null
}

/**
 * Catches render/effect crashes so the UI never stays a black empty root.
 * Also used as the recovery surface for window.onerror / unhandledrejection.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, info: null }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.setState({ info: info.componentStack ?? null })
    console.error('[nova] render error', error, info)
  }

  componentDidMount() {
    window.addEventListener('nova-fatal-error', this.onFatal as EventListener)
  }

  componentWillUnmount() {
    window.removeEventListener('nova-fatal-error', this.onFatal as EventListener)
  }

  onFatal = (event: Event) => {
    const detail = (event as CustomEvent<{ error?: Error; message?: string; stack?: string }>).detail
    const error =
      detail?.error ??
      new Error(detail?.message || 'Unbekannter Fehler')
    if (detail?.stack && !error.stack) {
      try {
        error.stack = detail.stack
      } catch {
        /* ignore */
      }
    }
    this.setState({ error, info: detail?.stack ?? error.stack ?? null })
  }

  reload = () => {
    window.location.reload()
  }

  openDemo = () => {
    try {
      forceApiMode('demo')
      resetNovaApi()
    } catch {
      /* ignore */
    }
    const url = new URL(window.location.href)
    url.searchParams.set('mock', '1')
    // Drop tokenized path when forcing demo from a broken desktop session.
    if (/^\/[a-f0-9]{64}\/?$/.test(url.pathname)) {
      url.pathname = '/'
    }
    window.location.href = url.toString()
  }

  render() {
    const { error, info } = this.state
    if (!error) return this.props.children

    const buildId = getNovaBuildId()
    return (
      <div
        data-testid="fatal-error-screen"
        style={{
          minHeight: '100%',
          margin: 0,
          padding: '2rem',
          background: '#f4f4f5',
          color: '#18181b',
          fontFamily: 'system-ui, sans-serif',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            width: 'min(40rem, 100%)',
            background: '#ffffff',
            border: '1px solid #d4d4d8',
            borderRadius: '12px',
            padding: '1.5rem',
            boxShadow: '0 10px 30px rgb(0 0 0 / 0.08)',
          }}
        >
          <div style={{ fontSize: '12px', color: '#52525b', marginBottom: '0.5rem' }}>
            Hybrid Build {buildId}
          </div>
          <h1 style={{ margin: '0 0 0.75rem', fontSize: '1.35rem', color: '#09090b' }}>
            NOVA konnte die Oberfläche nicht laden
          </h1>
          <p style={{ margin: '0 0 1rem', color: '#3f3f46', lineHeight: 1.5 }}>
            Ein Renderer-Fehler hat den Bildschirm geleert. Details unten — danach neu laden oder im
            Demo-Modus fortfahren.
          </p>
          <pre
            style={{
              margin: '0 0 1rem',
              padding: '0.75rem 1rem',
              background: '#fafafa',
              border: '1px solid #e4e4e7',
              borderRadius: '8px',
              color: '#b91c1c',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              fontSize: '13px',
            }}
          >
            {error.message || String(error)}
          </pre>
          {info ? (
            <details style={{ marginBottom: '1rem' }}>
              <summary style={{ cursor: 'pointer', color: '#52525b' }}>Stack anzeigen</summary>
              <pre
                style={{
                  marginTop: '0.5rem',
                  padding: '0.75rem',
                  background: '#fafafa',
                  border: '1px solid #e4e4e7',
                  borderRadius: '8px',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  fontSize: '11px',
                  color: '#27272a',
                  maxHeight: '16rem',
                  overflow: 'auto',
                }}
              >
                {info}
              </pre>
            </details>
          ) : null}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
            <button
              type="button"
              data-testid="fatal-reload"
              onClick={this.reload}
              style={{
                height: '2.25rem',
                padding: '0 1rem',
                borderRadius: '8px',
                border: 'none',
                background: '#0369a1',
                color: '#ffffff',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Neu laden
            </button>
            <button
              type="button"
              data-testid="fatal-demo"
              onClick={this.openDemo}
              style={{
                height: '2.25rem',
                padding: '0 1rem',
                borderRadius: '8px',
                border: '1px solid #d4d4d8',
                background: '#fafafa',
                color: '#18181b',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Im Demo-Modus öffnen
            </button>
          </div>
        </div>
      </div>
    )
  }
}

/** Install window-level handlers that feed the ErrorBoundary. */
export function installGlobalErrorHandlers() {
  const emit = (message: string, stack?: string, error?: Error) => {
    window.dispatchEvent(
      new CustomEvent('nova-fatal-error', {
        detail: { message, stack, error },
      }),
    )
  }

  window.onerror = (message, _source, _lineno, _colno, error) => {
    emit(String(message), error?.stack, error ?? undefined)
    return false
  }

  window.onunhandledrejection = (event) => {
    const reason = event.reason
    if (reason instanceof Error) emit(reason.message, reason.stack, reason)
    else emit(typeof reason === 'string' ? reason : 'Unhandled promise rejection')
  }
}
