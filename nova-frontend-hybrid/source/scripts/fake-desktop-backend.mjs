/**
 * Minimal contract-shaped fake backend for local adapter E2E.
 * Listens on 127.0.0.1:3920 with fixed token; serves /${token}/api/*
 *
 * Usage: node scripts/fake-desktop-backend.mjs
 */
import http from 'node:http'

export const FAKE_TOKEN = 'c'.repeat(64)
export const FAKE_PORT = 3920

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
  model: 'fake-model',
  baseURL: '',
  dailyLimitUsd: 5,
  inputPriceUsdPerMillion: 0,
  outputPriceUsdPerMillion: 0,
  allowUnknownModelPrices: true,
  monthlyLimitUsd: 25,
  secretStorage: 'electron-safeStorage',
}

const inference = {
  mode: 'local',
  status: 'ready',
  model: 'fake-model',
  port: 3928,
  hardware: 'CPU',
  gpuPreference: 'auto',
  download: { active: false, percent: 0, downloadedMb: 0, totalMb: 0, speedMBs: 0 },
  models: [{ id: 'fake-model', name: 'Fake Model', installed: true, compatibility: 'green' }],
}

function json(res, statusCode, body) {
  const payload = JSON.stringify(body)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': `http://127.0.0.1:${FAKE_PORT}`,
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

export function createFakeDesktopServer() {
  return http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      json(res, 204, {})
      return
    }
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${FAKE_PORT}`)
    const prefix = `/${FAKE_TOKEN}/api`
    if (!url.pathname.startsWith(prefix)) {
      // Serve a tiny shell page for the tokenized window URL
      if (url.pathname === `/${FAKE_TOKEN}` || url.pathname === `/${FAKE_TOKEN}/`) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end('<!doctype html><title>fake desktop</title><p>fake</p>')
        return
      }
      json(res, 404, { error: 'Not found' })
      return
    }
    const path = url.pathname.slice(prefix.length) || '/'
    const method = req.method ?? 'GET'
    const body = method === 'GET' ? {} : await readBody(req)

    if (method === 'GET' && path === '/status') return json(res, 200, status)
    if (method === 'GET' && path === '/config') return json(res, 200, config)
    if (method === 'POST' && path === '/config') {
      Object.assign(config, body)
      return json(res, 200, config)
    }
    if (method === 'GET' && path === '/inference') return json(res, 200, inference)
    if (method === 'GET' && path === '/code/workspace') return json(res, 200, { root: '/Users/fake/project' })
    if (method === 'GET' && path === '/chats') {
      return json(res, 200, [{ id: 'c1', name: 'Fake chat', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }])
    }
    if (method === 'GET' && path.startsWith('/chats/messages')) {
      return json(res, 200, [
        { id: 'm1', role: 'assistant', text: 'Fake backend ready.', agentName: 'NOVA', createdAt: new Date().toISOString() },
      ])
    }
    if (method === 'POST' && path === '/chat') {
      return json(res, 200, {
        answer: `Echo: ${String(body.text ?? '')}`,
        agent: { id: 'nova', name: 'NOVA' },
        automatic: true,
        estimatedMonthlySpendUsd: 0.5,
      })
    }
    if (method === 'GET' && path === '/agents') return json(res, 200, [{ id: 'coder', name: 'Coder' }])
    if (method === 'GET' && path === '/documents') return json(res, 200, [])
    if (method === 'GET' && path === '/tasks') return json(res, 200, [])
    if (method === 'GET' && path === '/logs') return json(res, 200, ['fake log'])
    if (method === 'GET' && path === '/code/rag') return json(res, 200, { enabled: true })
    if (method === 'GET' && path === '/pulse/news') return json(res, 200, { items: [], status: { enabled: true } })
    if (method === 'GET' && path === '/background') return json(res, 200, { active: false })
    if (method === 'GET' && path === '/workflows/schedule') {
      return json(res, 200, { dailyLimit: 10, todayCount: 0, schedules: [] })
    }
    if (method === 'GET' && path === '/dictation') {
      return json(res, 200, { webSpeech: 'renderer', webSpeechNote: 'fake', local: { engine: 'whisper-cli', ready: true } })
    }

    json(res, 200, { ok: true, path, method, body })
  })
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll('\\', '/'))
if (isMain || process.argv[1]?.endsWith('fake-desktop-backend.mjs')) {
  const server = createFakeDesktopServer()
  server.listen(FAKE_PORT, '127.0.0.1', () => {
    console.log(`Fake desktop backend http://127.0.0.1:${FAKE_PORT}/${FAKE_TOKEN}/api`)
  })
}
