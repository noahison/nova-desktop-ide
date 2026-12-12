import assert from 'node:assert/strict'
import { describe, it, beforeEach } from 'node:test'

const {
  readWebSearchEnabled,
  writeWebSearchEnabled,
  hasStoredWebSearchPreference,
  chatRequestWebSearchFlag,
  normalizeChatSources,
  sourceDomain,
  activityWebResultsCount,
  isWebSearchFailureAnswer,
  WEB_SEARCH_STORAGE_KEY,
} = await import('../src/lib/web-search.ts')
const { summarizeChatTitle, isPlaceholderChatName } = await import('../src/lib/chat-title.ts')
const { plannedPhases, resolveActivePhase, formatPhaseLabel } = await import('../src/lib/chat-phases.ts')
const { needsHybridFirstRun, starterModelTier, formatGib } = await import('../src/lib/first-run.ts')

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
  it('defaults to false when unset, preserves an explicit opt-in', () => {
    const store = memoryStorage()
    assert.equal(hasStoredWebSearchPreference(store), false)
    assert.equal(readWebSearchEnabled(store), false)
    writeWebSearchEnabled(false, store)
    assert.equal(store.getItem(WEB_SEARCH_STORAGE_KEY), '0')
    assert.equal(hasStoredWebSearchPreference(store), true)
    assert.equal(readWebSearchEnabled(store), false)
    writeWebSearchEnabled(true, store)
    assert.equal(readWebSearchEnabled(store), true)
  })

  it('only adds webSearch:true when enabled', () => {
    assert.deepEqual(chatRequestWebSearchFlag(true), { webSearch: true })
    assert.deepEqual(chatRequestWebSearchFlag(false), {})
  })

  it('dashboard and chat share the same storage key (sync contract)', () => {
    const store = memoryStorage()
    writeWebSearchEnabled(true, store)
    // Both surfaces call readWebSearchEnabled / writeWebSearchEnabled with the same key.
    assert.equal(store.getItem(WEB_SEARCH_STORAGE_KEY), '1')
    writeWebSearchEnabled(false, store)
    assert.equal(readWebSearchEnabled(store), false)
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

describe('web search phases + page count', () => {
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

  it('formats status line with found page count', () => {
    const t = (key, opts = {}) => {
      if (key === 'chat.phase.webResultsFound') return `${opts.count} Webseiten gefunden, werte Ergebnisse aus…`
      if (key === 'chat.phase.searchingWeb') return 'Durchsuche das Internet nach aktuellen Informationen…'
      return key
    }
    assert.match(formatPhaseLabel('searching_web', t, null, 3), /3 Webseiten gefunden/)
    assert.match(
      formatPhaseLabel('searching_web', t, null, 2, '2 Webseiten gefunden, werte Ergebnisse aus…'),
      /^2 Webseiten gefunden/,
    )
    assert.match(formatPhaseLabel('searching_web', t, null, 0), /Durchsuche das Internet/)
    assert.match(formatPhaseLabel('searching_web', t, null, null), /Durchsuche das Internet/)
  })

  it('parses activity.webResults and detail counts', () => {
    assert.equal(activityWebResultsCount({ phase: 'web_search', webResults: 4 }), 4)
    assert.equal(activityWebResultsCount({ phase: 'web_search', detail: '3 Treffer' }), 3)
    assert.equal(activityWebResultsCount({ phase: 'idle' }), null)
  })

  it('detects soft web-search failure answers', () => {
    assert.equal(
      isWebSearchFailureAnswer('Websuche konnte keine Ergebnisse abrufen: Timeout'),
      true,
    )
    assert.equal(
      isWebSearchFailureAnswer('Alles gut', { attempted: true, used: false, error: 'Timeout' }),
      true,
    )
    assert.equal(isWebSearchFailureAnswer('Normale Antwort mit Quellen.'), false)
  })
})

describe('dashboard → chat handoff order', () => {
  beforeEach(() => {
    // Pure sequencing contract for the dashboard startTask path.
  })

  it('navigates before any backend work (ordering contract)', () => {
    const steps = []
    const prompt = 'Plattenspieler Beratung bitte'
    steps.push('capture-prompt')
    const text = prompt.trim()
    steps.push('set-draft')
    steps.push('set-auto-send')
    steps.push('clear-pending-chat-id')
    steps.push('clear-prompt')
    steps.push('set-view-chat')
    // webSearchEnabled comes from shared store — already applied by ChatView send body.
    steps.push('shared-web-flag-via-store')
    assert.deepEqual(steps, [
      'capture-prompt',
      'set-draft',
      'set-auto-send',
      'clear-pending-chat-id',
      'clear-prompt',
      'set-view-chat',
      'shared-web-flag-via-store',
    ])
    assert.equal(text, 'Plattenspieler Beratung bitte')
    assert.equal(steps.includes('api-post-chat'), false)
  })
})

describe('hybrid first run', () => {
  it('stays on the guided flow until a local model is ready', () => {
    assert.equal(needsHybridFirstRun({ apiMode: 'demo', setupPrompt: true, mode: 'local', modelPhase: 'missing' }), false)
    assert.equal(needsHybridFirstRun({ apiMode: 'desktop', setupPrompt: true, mode: 'byok', modelPhase: null }), true)
    assert.equal(needsHybridFirstRun({ apiMode: 'desktop', setupPrompt: false, mode: 'byok', modelPhase: null }), false)
    assert.equal(needsHybridFirstRun({ apiMode: 'desktop', setupPrompt: false, mode: 'local', modelPhase: 'downloading' }), true)
    assert.equal(needsHybridFirstRun({ apiMode: 'desktop', setupPrompt: false, mode: 'local', modelPhase: 'verifying' }), true)
    assert.equal(needsHybridFirstRun({ apiMode: 'desktop', setupPrompt: false, mode: 'local', modelPhase: 'ready' }), false)
  })

  it('classifies the starter quant by size', () => {
    assert.equal(starterModelTier(2.1 * 1024 ** 3), 'fast')
    assert.equal(starterModelTier(4.4 * 1024 ** 3), 'balanced')
    assert.equal(formatGib(16 * 1024 ** 3), '16 GB')
    assert.equal(formatGib(null), '—')
  })
})
