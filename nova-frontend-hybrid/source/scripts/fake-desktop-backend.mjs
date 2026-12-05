/**
 * Contract-shaped fake backend for adapter / black-screen E2E.
 * Serves REAL desktop response shapes (InferenceSnapshot, {nodes}, log objects,
 * Windows workspace roots) — not the demo UI shapes.
 *
 * Usage: node scripts/fake-desktop-backend.mjs
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const FAKE_TOKEN = 'c'.repeat(64)
export const FAKE_PORT = 3920
const __dirname = path.dirname(fileURLToPath(import.meta.url))

const status = {
  agent: 'stopped',
  heartbeat: 'stopped',
  autonomousAvailable: false,
  heartbeatAvailable: false,
  selfModificationAvailable: false,
  reason: 'Fake desktop backend',
  monthlyEstimatedUsd: 0.5,
  dailyEstimatedUsd: 0.05,
  monthlyLimitUsd: 25,
  dailyLimitUsd: 5,
  budgetState: 'ok',
}

const config = {
  hasApiKey: false,
  maskedApiKey: '',
  keySource: 'none',
  secureStorageAvailable: true,
  model: 'qwen2.5-3b-instruct',
  baseURL: '',
  dailyLimitUsd: 5,
  inputPriceUsdPerMillion: 0,
  outputPriceUsdPerMillion: 0,
  allowUnknownModelPrices: true,
  monthlyLimitUsd: 25,
  secretStorage: 'electron-safeStorage',
}

/** Real InferenceCoordinator.snapshot() shape */
function inferenceSnapshot() {
  return {
    mode: 'local',
    switchable: true,
    activeSessions: 0,
    ollamaDetected: false,
    selectionReason: 'selected',
    hardware: {
      ramBytes: 16 * 1024 ** 3,
      vramBytes: null,
      cpuCores: 8,
      avx2: true,
      arch: 'x64',
      freeDiskBytes: 200 * 1024 ** 3,
      instructionProbe: 'ok',
      cpuModel: 'Fake CPU',
      gpuName: null,
      cuda: false,
      metal: false,
      gpuBackend: 'none',
    },
    gpu: { backend: 'none', preference: 'auto', layers: 0, capacity: 33 },
    models: [
      { id: 'qwen2.5-3b-instruct', label: 'Qwen2.5 3B', bytes: 2_104_932_768, fits: true, recommended: true },
      { id: 'qwen2.5-7b-instruct', label: 'Qwen2.5 7B', bytes: 4_683_074_240, fits: true, recommended: false },
    ],
    setup: { choice: 'accepted', prompt: false },
    model: {
      id: 'qwen2.5-3b-instruct',
      label: 'Qwen2.5 3B',
      bytes: 2_104_932_768,
      received: 2_104_932_768,
      supportsTools: true,
      phase: 'ready',
      error: null,
      speed: {},
    },
    runtime: { phase: 'ready', baseUrl: 'http://127.0.0.1:3928' },
    engine: { missing: false, message: null },
    byok: { provider: null, hasKey: false, baseURL: '', model: '' },
  }
}

/** Empty / partial snapshot for stress cases */
function inferencePartial() {
  return {
    mode: 'byok',
    switchable: true,
    activeSessions: 0,
    ollamaDetected: false,
    selectionReason: null,
    hardware: null,
    gpu: { backend: 'none', preference: 'off', layers: 0, capacity: 0 },
    models: [],
    setup: { choice: 'pending', prompt: true },
    model: null,
    runtime: { phase: 'stopped', baseUrl: null },
    engine: { missing: false, message: null },
    byok: { provider: 'openrouter', hasKey: false, baseURL: '', model: '' },
  }
}

let workspaceRoot = 'C:\\Users\\nova\\Documents\\Project'
let usePartialInference = false

const tree = {
  nodes: [
    {
      name: 'src',
      path: 'src',
      kind: 'dir',
      bytes: 0,
      children: [
        { name: 'App.tsx', path: 'src/App.tsx', kind: 'file', bytes: 120, children: [] },
        { name: 'main.tsx', path: 'src/main.tsx', kind: 'file', bytes: 80, children: [] },
      ],
    },
    { name: 'README.md', path: 'README.md', kind: 'file', bytes: 40, children: [] },
  ],
}

function json(res, statusCode, body, origin) {
  const payload = JSON.stringify(body)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': origin || `http://127.0.0.1:${FAKE_PORT}`,
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
  })
  res.end(payload)
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (!raw) return resolve({})
      try {
        resolve(JSON.parse(raw))
      } catch {
        resolve({})
      }
    })
  })
}

function contentType(filePath) {
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8'
  if (filePath.endsWith('.js')) return 'text/javascript; charset=utf-8'
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8'
  if (filePath.endsWith('.svg')) return 'image/svg+xml'
  if (filePath.endsWith('.json')) return 'application/json'
  return 'application/octet-stream'
}

function tryServeDist(res, distDir, urlPath) {
  if (!distDir) return false
  const relative = urlPath.replace(/^\//, '') || 'index.html'
  const candidate = path.normalize(path.join(distDir, relative))
  if (!candidate.startsWith(path.normalize(distDir))) return false
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) return false
  res.writeHead(200, { 'Content-Type': contentType(candidate) })
  res.end(fs.readFileSync(candidate))
  return true
}

export function createFakeDesktopServer(options = {}) {
  if (options.partialInference) usePartialInference = true
  if (typeof options.workspaceRoot === 'string') workspaceRoot = options.workspaceRoot
  const distDir = options.distDir ? path.resolve(options.distDir) : null

  return http.createServer(async (req, res) => {
    const origin = req.headers.origin || `http://127.0.0.1:${FAKE_PORT}`
    if (req.method === 'OPTIONS') {
      json(res, 204, {}, origin)
      return
    }
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${FAKE_PORT}`)
    const prefix = `/${FAKE_TOKEN}/api`
    if (!url.pathname.startsWith(prefix)) {
      const uiBase = `/${FAKE_TOKEN}`
      if (url.pathname === uiBase || url.pathname === `${uiBase}/`) {
        if (tryServeDist(res, distDir, '/index.html')) return
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end('<!doctype html><title>fake desktop</title><p>fake</p>')
        return
      }
      if (url.pathname.startsWith(`${uiBase}/`)) {
        const assetPath = url.pathname.slice(uiBase.length)
        if (tryServeDist(res, distDir, assetPath)) return
      }
      // Also allow absolute /assets from relative base when opened oddly
      if (url.pathname.startsWith('/assets/') && tryServeDist(res, distDir, url.pathname)) return
      json(res, 404, { error: 'Not found' }, origin)
      return
    }
    const path = url.pathname.slice(prefix.length) || '/'
    const method = req.method ?? 'GET'
    const body = method === 'GET' ? {} : await readBody(req)

    if (method === 'GET' && path === '/status') return json(res, 200, status, origin)
    if (method === 'GET' && path === '/config') return json(res, 200, config, origin)
    if (method === 'GET' && path === '/inference') {
      return json(res, 200, usePartialInference ? inferencePartial() : inferenceSnapshot(), origin)
    }
    if (method === 'POST' && path === '/inference/setup') {
      const keys = Object.keys(body)
      if (keys.length !== 1 || keys[0] !== 'action' || (body.action !== 'start' && body.action !== 'cancel')) {
        return json(res, 400, { error: 'Ungültige Modellaktion.' }, origin)
      }
      return json(res, 200, inferenceSnapshot(), origin)
    }
    if (method === 'POST' && path === '/inference/model') {
      if (Object.keys(body).length !== 1 || typeof body.id !== 'string') {
        return json(res, 400, { error: 'Unbekanntes Modell.' }, origin)
      }
      return json(res, 200, inferenceSnapshot(), origin)
    }
    if (method === 'POST' && path === '/inference/gpu') {
      return json(res, 200, inferenceSnapshot(), origin)
    }
    if (method === 'POST' && path === '/inference/mode') {
      return json(res, 200, inferenceSnapshot(), origin)
    }
    if (method === 'GET' && path === '/code/workspace') {
      return json(res, 200, { root: workspaceRoot }, origin)
    }
    if (method === 'POST' && path === '/code/workspace') {
      workspaceRoot = String(body.root ?? workspaceRoot)
      return json(res, 200, { root: workspaceRoot }, origin)
    }
    if (method === 'GET' && path === '/code/tree') return json(res, 200, tree, origin)
    if (method === 'GET' && path === '/code/git') {
      return json(
        res,
        200,
        {
          available: true,
          branch: 'main',
          files: [{ path: 'src/App.tsx', status: 'M' }],
          commits: [{ hash: 'abc1234', subject: 'chore: fake', date: new Date().toISOString() }],
          skipped: [],
        },
        origin,
      )
    }
    if (method === 'GET' && path === '/logs') {
      // Real desktop shape — objects, not strings (dashboard used to crash on this).
      return json(
        res,
        200,
        [
          { time: '2026-12-05T18:00:00.000Z', message: 'Desktop ready' },
          { time: '2026-12-05T18:00:01.000Z', message: 'Lokales Modell bereit' },
        ],
        origin,
      )
    }
    if (method === 'GET' && path === '/agents') return json(res, 200, [], origin)
    if (method === 'GET' && path === '/documents') return json(res, 200, [], origin)
    if (method === 'GET' && path === '/tasks') return json(res, 200, [], origin)
    if (method === 'GET' && path === '/chats') return json(res, 200, [], origin)
    if (method === 'GET' && path === '/audit') return json(res, 200, [], origin)
    if (method === 'GET' && path === '/dictation') {
      return json(
        res,
        200,
        { webSpeech: 'renderer', webSpeechNote: 'fake', local: { engine: 'whisper-cli', ready: false, reason: 'fake' } },
        origin,
      )
    }
    if (method === 'GET' && path === '/pulse/news') return json(res, 200, { items: [], status: 'idle' }, origin)
    if (method === 'GET' && path === '/background') return json(res, 200, { active: false }, origin)
    if (method === 'GET' && path === '/workflows/schedule') {
      return json(res, 200, { dailyLimit: 10, todayCount: 0, schedules: [] }, origin)
    }
    if (method === 'GET' && path === '/code/rag') return json(res, 200, { enabled: true }, origin)
    if (method === 'GET' && path === '/code/index') {
      return json(res, 200, { state: 'ready', root: workspaceRoot, files: 2, chunks: 4 }, origin)
    }
    if (method === 'GET' && path === '/prompts') return json(res, 200, [], origin)
    if (method === 'GET' && path === '/skills/quarantine') return json(res, 200, [], origin)
    if (method === 'GET' && path === '/memory') return json(res, 200, [], origin)

    json(res, 404, { error: `No fake route ${method} ${path}` }, origin)
  })
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMain) {
  const distDir = process.env.NOVA_FAKE_DIST || path.resolve(__dirname, '../dist')
  const server = createFakeDesktopServer({
    distDir: fs.existsSync(distDir) ? distDir : null,
    workspaceRoot: process.env.NOVA_FAKE_WORKSPACE || 'C:\\Users\\nova\\Documents\\Project',
    partialInference: process.env.NOVA_FAKE_PARTIAL === '1',
  })
  server.listen(FAKE_PORT, '127.0.0.1', () => {
    console.log(`fake desktop backend http://127.0.0.1:${FAKE_PORT}/${FAKE_TOKEN}/`)
    console.log(`api http://127.0.0.1:${FAKE_PORT}/${FAKE_TOKEN}/api`)
    if (fs.existsSync(distDir)) console.log(`serving dist from ${distDir}`)
  })
}
