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

  it('normalizes desktop {nodes,kind} tree to FileNode[]', async () => {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        nodes: [
          {
            name: 'src',
            path: 'src',
            kind: 'dir',
            bytes: 0,
            children: [{ name: 'App.tsx', path: 'src/App.tsx', kind: 'file', bytes: 12, children: [] }],
          },
        ],
      }),
    })
    const api = createElectronApi()
    const tree = await api.get('/code/tree')
    assert.ok(Array.isArray(tree))
    assert.equal(tree[0].type, 'directory')
    assert.equal(tree[0].children[0].type, 'file')
    assert.equal(tree[0].children[0].path, 'src/App.tsx')
  })

  it('normalizes desktop inference snapshot installed flags', async () => {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        mode: 'local',
        switchable: true,
        activeSessions: 0,
        ollamaDetected: false,
        selectionReason: 'selected',
        hardware: { ramBytes: 16e9, vramBytes: null, cpuCores: 8, avx2: true, arch: 'x64', freeDiskBytes: 1e12, instructionProbe: 'ok' },
        gpu: { backend: 'none', preference: 'auto', layers: 0, capacity: 33 },
        models: [
          { id: 'qwen2.5-3b-instruct', label: 'Qwen 3B', bytes: 2e9, fits: true, recommended: true },
          { id: 'qwen2.5-7b-instruct', label: 'Qwen 7B', bytes: 4e9, fits: true, recommended: false },
        ],
        setup: { choice: 'accepted', prompt: false },
        model: {
          id: 'qwen2.5-3b-instruct',
          label: 'Qwen 3B',
          bytes: 2e9,
          received: 2e9,
          supportsTools: true,
          phase: 'ready',
          error: null,
          speed: {},
        },
        runtime: { phase: 'ready', baseUrl: 'http://127.0.0.1:3928' },
        engine: { missing: false, message: null },
        byok: { provider: null, hasKey: false, baseURL: '', model: '' },
      }),
    })
    const api = createElectronApi()
    const snap = await api.get('/inference')
    assert.equal(snap.model, 'qwen2.5-3b-instruct')
    assert.equal(snap.gpuPreference, 'auto')
    const installed = snap.models.find((m) => m.id === 'qwen2.5-3b-instruct')
    const other = snap.models.find((m) => m.id === 'qwen2.5-7b-instruct')
    assert.equal(installed.installed, true)
    assert.equal(other.installed, false)
    assert.equal(snap.download?.active, false)
    assert.equal(snap.hardwareProfile.ramBytes, 16e9)
    assert.equal(snap.hardwareProfile.freeDiskBytes, 1e12)
    assert.equal(snap.hardwareProfile.backend, 'none')
    assert.equal(snap.selectionReason, 'selected')
  })

  it('rejects setup bodies with extra id field in mock', async () => {
    forceApiMode('demo')
    resetNovaApi()
    const api = getNovaApi()
    await assert.rejects(() => api.post('/inference/setup', { action: 'start', id: 'x' }), (err) => {
      assert.ok(err instanceof ApiError)
      assert.match(err.message, /Modellaktion/)
      return true
    })
  })

  it('keeps /logs as safe array of entries (objects allowed)', async () => {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => [
        { time: '2026-12-05T18:00:00.000Z', message: 'Desktop ready' },
        'plain string log',
      ],
    })
    const api = createElectronApi()
    const logs = await api.get('/logs')
    assert.ok(Array.isArray(logs))
    assert.equal(typeof logs[0], 'object')
    assert.equal(logs[1], 'plain string log')
  })
})

describe('safe log rendering helpers', () => {
  it('logLineText formats object logs', async () => {
    const { logLineText, asArray } = await import('../src/lib/safe.ts')
    assert.match(logLineText({ time: 't', message: 'm' }), /t m/)
    assert.equal(logLineText('plain'), 'plain')
    assert.deepEqual(asArray(null), [])
    assert.deepEqual(asArray([1]), [1])
  })
})
