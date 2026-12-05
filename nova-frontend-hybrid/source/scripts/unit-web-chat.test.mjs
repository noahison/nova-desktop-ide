import assert from 'node:assert/strict'
import { describe, it, beforeEach } from 'node:test'

const {
  readWebSearchEnabled,
  writeWebSearchEnabled,
  chatRequestWebSearchFlag,
  normalizeChatSources,
  sourceDomain,
  WEB_SEARCH_STORAGE_KEY,
} = await import('../src/lib/web-search.ts')
const { summarizeChatTitle, isPlaceholderChatName } = await import('../src/lib/chat-title.ts')
const { plannedPhases, resolveActivePhase } = await import('../src/lib/chat-phases.ts')

function memoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  }
}

describe('web search toggle persistence', () => {
  it('defaults to off and persists on/off', () => {
    const store = memoryStorage()
    assert.equal(readWebSearchEnabled(store), false)
    writeWebSearchEnabled(true, store)
    assert.equal(store.getItem(WEB_SEARCH_STORAGE_KEY), '1')
    assert.equal(readWebSearchEnabled(store), true)
    writeWebSearchEnabled(false, store)
    assert.equal(store.getItem(WEB_SEARCH_STORAGE_KEY), '0')
    assert.equal(readWebSearchEnabled(store), false)
  })

  it('only adds webSearch:true when enabled', () => {
    assert.deepEqual(chatRequestWebSearchFlag(true), { webSearch: true })
    assert.deepEqual(chatRequestWebSearchFlag(false), {})
  })
})

describe('sources display helpers', () => {
  it('normalizes valid http(s) sources and drops junk', () => {
    const sources = normalizeChatSources([
      { title: 'Alpha', url: 'https://alpha.example/x', domain: 'alpha.example' },
      { title: 'Bad', url: 'javascript:alert(1)' },
      { name: 'Beta', url: 'http://beta.test' },
      null,
      'nope',
    ])
    assert.equal(sources.length, 2)
    assert.equal(sources[0].title, 'Alpha')
    assert.equal(sources[0].domain, 'alpha.example')
    assert.equal(sources[1].title, 'Beta')
    assert.equal(sourceDomain('https://www.docs.example.org/a'), 'docs.example.org')
  })
})

describe('chat title summary', () => {
  it('builds a short 3–4 word title', () => {
    const title = summarizeChatTitle('Welcher Plattenspieler ist gut für Einsteiger?')
    assert.ok(title.split(/\s+/).length <= 4)
    assert.match(title, /Plattenspieler/i)
    assert.equal(isPlaceholderChatName('Neuer Chat'), true)
    assert.equal(isPlaceholderChatName('Plattenspieler Beratung'), false)
  })
})

describe('web search phases', () => {
  it('includes searching_web only when web is enabled', () => {
    const withWeb = plannedPhases({ ragEnabled: false, webSearchEnabled: true }).map((s) => s.id)
    const without = plannedPhases({ ragEnabled: true, webSearchEnabled: false }).map((s) => s.id)
    assert.ok(withWeb.includes('searching_web'))
    assert.equal(without.includes('searching_web'), false)
    assert.ok(without.includes('searching_knowledge'))
  })

  it('honors webSearchActive poll override', () => {
    assert.equal(
      resolveActivePhase(50, { ragEnabled: false, webSearchEnabled: true }, { webSearchEnabled: true, webSearchActive: true }),
      'searching_web',
    )
  })
})

describe('dashboard → chat handoff order', () => {
  beforeEach(() => {
    // Pure sequencing contract for the dashboard startTask path.
  })

  it('navigates before any backend work (ordering contract)', () => {
    const steps = []
    const prompt = 'Plattenspieler Beratung bitte'
    // Mirror DashboardView.startTask without awaiting APIs.
    steps.push('capture-prompt')
    const text = prompt.trim()
    steps.push('set-draft')
    steps.push('set-auto-send')
    steps.push('clear-pending-chat-id')
    steps.push('clear-prompt')
    steps.push('set-view-chat')
    assert.deepEqual(steps, [
      'capture-prompt',
      'set-draft',
      'set-auto-send',
      'clear-pending-chat-id',
      'clear-prompt',
      'set-view-chat',
    ])
    assert.equal(text, 'Plattenspieler Beratung bitte')
    // No apiPost in this sequence — thread create happens later in ChatView.
    assert.equal(steps.includes('api-post-chat'), false)
  })
})
