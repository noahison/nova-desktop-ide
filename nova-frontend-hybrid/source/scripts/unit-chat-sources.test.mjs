import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

const {
  stripTrailingSourcesBlock,
  mergeChatSources,
  prepareAssistantDisplay,
} = await import('../src/lib/chat-sources-parse.ts')

describe('stripTrailingSourcesBlock', () => {
  it('strips ### Quellen with markdown + bare links (DE)', () => {
    const text = [
      'Hier ist die Zusammenfassung der Lage.',
      '',
      '### Quellen',
      '- [Alpha](https://alpha.example/a)',
      '- Beta — https://beta.example/b',
      'https://gamma.example/c',
    ].join('\n')
    const { displayText, parsedSources } = stripTrailingSourcesBlock(text)
    assert.equal(displayText, 'Hier ist die Zusammenfassung der Lage.')
    assert.equal(parsedSources.length, 3)
    assert.equal(parsedSources[0].url, 'https://alpha.example/a')
    assert.equal(parsedSources[0].title, 'Alpha')
    assert.equal(parsedSources[1].url, 'https://beta.example/b')
    assert.match(parsedSources[1].title, /Beta/i)
    assert.equal(parsedSources[2].url, 'https://gamma.example/c')
  })

  it('strips Sources: / **Sources** / ## Source variants (EN)', () => {
    for (const heading of ['Sources:', '**Sources**', '## Source', '### References', 'Citations:']) {
      const text = `Answer body.\n\n${heading}\n1. [Docs](https://docs.example/x)\n2. https://news.example/y`
      const { displayText, parsedSources } = stripTrailingSourcesBlock(text)
      assert.equal(displayText, 'Answer body.', `heading=${heading}`)
      assert.equal(parsedSources.length, 2, `heading=${heading}`)
    }
  })

  it('strips Quellen: plain heading', () => {
    const text = 'Antwort.\n\nQuellen:\n- https://a.example/1\n- https://b.example/2'
    const { displayText, parsedSources } = stripTrailingSourcesBlock(text)
    assert.equal(displayText, 'Antwort.')
    assert.equal(parsedSources.length, 2)
  })

  it('does not false-positive mid-answer "Quellen" prose', () => {
    const text = [
      'Die Quellen der Daten liegen im Archiv.',
      '',
      'Weitere Erläuterungen folgen ohne Linkliste.',
      'Das ist normales Fließtext ohne URL-Block am Ende.',
    ].join('\n')
    const { displayText, parsedSources } = stripTrailingSourcesBlock(text)
    assert.equal(displayText, text)
    assert.equal(parsedSources.length, 0)
  })

  it('does not strip early "Sources" heading in long answers without trailing list', () => {
    const body = 'x'.repeat(320)
    const text = `Sources\n\n${body}\n\nClosing paragraph without links.`
    const { displayText, parsedSources } = stripTrailingSourcesBlock(text)
    assert.equal(displayText, text)
    assert.equal(parsedSources.length, 0)
  })

  it('keeps body when heading has no urls/list', () => {
    const text = 'Fertig.\n\n### Quellen\nKeine Einträge.'
    const { displayText, parsedSources } = stripTrailingSourcesBlock(text)
    assert.equal(displayText, text)
    assert.equal(parsedSources.length, 0)
  })
})

describe('mergeChatSources + prepareAssistantDisplay', () => {
  it('unions API sources with parsed links and dedupes by URL', () => {
    const text = [
      'Kurzantwort.',
      '',
      '### Quellen',
      '- [Aktuell](https://example.com/aktuell)',
      '- Extra — https://wiki.example.edu/extra',
      '- https://docs.example.org/guide/',
    ].join('\n')
    const api = [
      { title: 'Aktuelle Übersicht', url: 'https://example.com/aktuell' },
      { title: 'Hintergrund & Tipps', url: 'https://docs.example.org/guide' },
    ]
    const { displayText, sources } = prepareAssistantDisplay(text, api)
    assert.equal(displayText, 'Kurzantwort.')
    assert.equal(sources.length, 3)
    const urls = sources.map((s) => s.url)
    assert.ok(urls.some((u) => u.includes('example.com/aktuell')))
    assert.ok(urls.some((u) => u.includes('docs.example.org/guide')))
    assert.ok(urls.some((u) => u.includes('wiki.example.edu/extra')))
    // Prefer richer API title when URLs collide
    const aktuell = sources.find((s) => s.url.includes('aktuell'))
    assert.equal(aktuell?.title, 'Aktuelle Übersicht')
  })

  it('mergeChatSources skips invalid urls and prefers non-domain titles', () => {
    const merged = mergeChatSources(
      [{ title: 'example.com', url: 'https://example.com/a', domain: 'example.com' }],
      [{ title: 'Nice Title', url: 'https://example.com/a/' }],
      [{ title: 'Bad', url: 'javascript:alert(1)' }],
    )
    assert.equal(merged.length, 1)
    assert.equal(merged[0].title, 'Nice Title')
  })
})
