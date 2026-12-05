import assert from 'node:assert/strict'
import { describe, it, beforeEach, afterEach } from 'node:test'

function installWindow(href = 'http://localhost:5174/') {
  const url = new URL(href)
  const store = new Map()
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  }
  const location = {
    href,
    protocol: url.protocol,
    hostname: url.hostname,
    pathname: url.pathname,
    search: url.search,
    get host() {
      return url.host
    },
  }
  /** @type {any} */
  const win = {
    location,
    localStorage,
    novaDesktop: undefined,
    electronAPI: undefined,
    history: {
      replaceState: (_s, _t, next) => {
        const u = new URL(String(next), href)
        location.href = u.href
        location.protocol = u.protocol
        location.hostname = u.hostname
        location.pathname = u.pathname
        location.search = u.search
      },
    },
  }
  globalThis.window = win
  globalThis.localStorage = localStorage
  return win
}

installWindow()

const {
  resolveApiMode,
  forceApiMode,
  clearForcedApiMode,
  hasDesktopSessionPath,
  getApiMode,
} = await import('../src/services/mode.ts')
const { createElectronApi, createMockApi, getNovaApi, resetNovaApi } = await import('../src/services/nova-api.ts')
const { ApiError } = await import('../src/services/errors.ts')

describe('adapter mode selection', () => {
  beforeEach(() => {
    clearForcedApiMode()
    resetNovaApi()
    installWindow('http://localhost:5174/')
  })

  afterEach(() => {
    clearForcedApiMode()
    resetNovaApi()
  })

  it('defaults to demo without token path', () => {
    assert.equal(resolveApiMode(), 'demo')
  })

  it('honors ?mock=1 override even with desktop session', () => {
    const token = 'a'.repeat(64)
    installWindow(`http://127.0.0.1:3920/${token}/?mock=1`)
    window.novaDesktop = { pickDirectory: async () => '/tmp' }
    assert.equal(resolveApiMode(), 'demo')
  })

  it('selects desktop on tokenized 127.0.0.1 path', () => {
    const token = 'a'.repeat(64)
    installWindow(`http://127.0.0.1:3920/${token}/`)
    window.novaDesktop = { pickDirectory: async () => '/tmp' }
    assert.equal(hasDesktopSessionPath(), true)
    assert.equal(resolveApiMode(), 'desktop')
  })

  it('forceApiMode persists demo override', () => {
    forceApiMode('demo')
    assert.equal(getApiMode(), 'demo')
    assert.equal(localStorage.getItem('nova.api.mode'), 'demo')
  })

  it('getNovaApi returns mock client in demo mode', async () => {
    forceApiMode('demo')
    resetNovaApi()
    const api = getNovaApi()
    assert.equal(api.mode, 'demo')
    const status = await api.get('/status')
    assert.equal(typeof status.dailyEstimatedUsd, 'number')
  })
})

describe('electron adapter against mocked fetch', () => {
  beforeEach(() => {
    clearForcedApiMode()
    resetNovaApi()
    const token = 'b'.repeat(64)
    installWindow(`http://127.0.0.1:3920/${token}/`)
    window.novaDesktop = {
      pickDirectory: async () => '/Users/real/project',
      setLocale: () => undefined,
    }
    forceApiMode('desktop', false)
  })

  afterEach(() => {
    clearForcedApiMode()
    resetNovaApi()
    // @ts-expect-error cleanup
    delete globalThis.fetch
  })

  it('GETs /status via tokenized REST base', async () => {
    const calls = []
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), method: init?.method ?? 'GET' })
      return {
        ok: true,
        status: 200,
        json: async () => ({
          agent: 'stopped',
          heartbeat: 'stopped',
          autonomousAvailable: false,
          heartbeatAvailable: false,
          selfModificationAvailable: false,
          monthlyEstimatedUsd: 1.2,
          dailyEstimatedUsd: 0.1,
          monthlyLimitUsd: 25,
          dailyLimitUsd: 5,
          budgetState: 'ok',
        }),
      }
    }
    const api = createElectronApi()
    const status = await api.get('/status')
    assert.equal(status.budgetState, 'ok')
    assert.match(calls[0].url, /\/b{64}\/api\/status$/)
  })

  it('throws ApiError on non-OK response', async () => {
    globalThis.fetch = async () => ({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Busy', code: 'busy' }),
    })
    const api = createElectronApi()
    await assert.rejects(() => api.post('/chat', { text: 'hi', automatic: true }), (err) => {
      assert.ok(err instanceof ApiError)
      assert.equal(err.status, 409)
      assert.equal(err.code, 'busy')
      return true
    })
  })

  it('uses native pickDirectory from bridge', async () => {
    const api = createElectronApi()
    assert.equal(await api.pickDirectory(), '/Users/real/project')
  })

  it('mock pickDirectory returns demo path', async () => {
    const api = createMockApi()
    assert.equal(await api.pickDirectory(), '/Users/demo/nova-project')
  })
})
