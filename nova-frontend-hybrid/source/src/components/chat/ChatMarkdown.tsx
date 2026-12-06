import type { ReactNode } from 'react'

function inline(text: string, keyPrefix: string): ReactNode[] {
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g
  const nodes: ReactNode[] = []
  let last = 0
  let index = 0
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0
    if (start > last) nodes.push(plain(text.slice(last, start)))
    const token = match[0]
    const key = `${keyPrefix}-${index}`
    index += 1
    if (token.startsWith('**')) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('`')) {
      nodes.push(
        <code key={key} className="rounded bg-[var(--elevated)] px-1 py-0.5 font-mono text-[0.85em]">
          {token.slice(1, -1)}
        </code>,
      )
    } else {
      const labeled = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/)
      if (labeled) {
        nodes.push(
          <a key={key} href={labeled[2]} className="text-[var(--accent)] underline-offset-2 hover:underline" target="_blank" rel="noreferrer">
            {labeled[1]}
          </a>,
        )
      }
    }
    last = start + token.length
  }
  if (last < text.length) nodes.push(plain(text.slice(last)))
  return nodes
}

/** Drops leftover hash and asterisk markers that were not a real bold, code, or link token. */
function plain(text: string): string {
  return text.replace(/[#*]{1,}/g, '')
}

/** Renders a small, safe markdown subset. Raw # and * markers never stay visible. */
export function ChatMarkdown({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let paragraph: string[] = []
  let list: string[] = []
  let code: string[] | null = null
  let key = 0

  function flushParagraph() {
    if (!paragraph.length) return
    const body = paragraph.join(' ').trim()
    paragraph = []
    if (!body) return
    blocks.push(
      <p key={key} className="mb-2 last:mb-0 leading-relaxed">
        {inline(body, `p${key}`)}
      </p>,
    )
    key += 1
  }

  function flushList() {
    if (!list.length) return
    const items = list
    list = []
    blocks.push(
      <ul key={key} className="mb-2 list-disc space-y-1 pl-5 last:mb-0">
        {items.map((item, itemIndex) => (
          <li key={`${key}-${itemIndex}`}>{inline(item, `l${key}-${itemIndex}`)}</li>
        ))}
      </ul>,
    )
    key += 1
  }

  for (const line of lines) {
    if (code) {
      if (line.trim().startsWith('```')) {
        blocks.push(
          <pre key={key} className="mb-2 overflow-x-auto rounded-md bg-[var(--elevated)] p-3 font-mono text-[12px] leading-relaxed last:mb-0">
            <code>{code.join('\n')}</code>
          </pre>,
        )
        key += 1
        code = null
      } else code.push(line)
      continue
    }
    if (line.trim().startsWith('```')) {
      flushParagraph()
      flushList()
      code = []
      continue
    }
    const heading = line.match(/^(#{1,6})\s*(.+)$/)
    const bullet = line.match(/^\s*(?:[-*]|\d+\.)\s+(.+)$/)
    if (heading) {
      flushParagraph()
      flushList()
      const level = heading[1]!.length
      const className = level === 1 ? 'mb-2 text-base font-semibold' : 'mb-1.5 text-sm font-semibold'
      blocks.push(
        <h3 key={key} className={className}>
          {inline(heading[2]!, `h${key}`)}
        </h3>,
      )
      key += 1
      continue
    }
    if (bullet) {
      flushParagraph()
      list.push(bullet[1]!)
      continue
    }
    if (!line.trim()) {
      flushParagraph()
      flushList()
      continue
    }
    flushList()
    paragraph.push(line.trim())
  }
  flushParagraph()
  flushList()
  if (code?.length) {
    blocks.push(
      <pre key={key} className="mb-2 overflow-x-auto rounded-md bg-[var(--elevated)] p-3 font-mono text-[12px] last:mb-0">
        <code>{code.join('\n')}</code>
      </pre>,
    )
  }
  return <div className="chat-markdown text-sm text-[var(--fg)]">{blocks}</div>
}
