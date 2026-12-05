/**
 * Heuristic 3–4 word chat titles for demo / until the backend returns `title`.
 * Assumption (until web-search-contract.md): response field is `title` (string);
 * backend may also rename the chat server-side — FE still applies rename if returned.
 */

const STOP = new Set([
  'der',
  'die',
  'das',
  'ein',
  'eine',
  'einen',
  'einem',
  'und',
  'oder',
  'für',
  'mit',
  'von',
  'zu',
  'im',
  'in',
  'am',
  'auf',
  'an',
  'bei',
  'bitte',
  'mir',
  'mich',
  'dir',
  'dich',
  'kannst',
  'könntest',
  'du',
  'wie',
  'was',
  'welche',
  'welcher',
  'welches',
  'ist',
  'sind',
  'habe',
  'hab',
  'braucht',
  'brauche',
  'the',
  'a',
  'an',
  'and',
  'or',
  'for',
  'with',
  'from',
  'to',
  'of',
  'please',
  'can',
  'could',
  'you',
  'what',
  'how',
  'which',
  'is',
  'are',
  'do',
  'does',
  'me',
  'my',
  'i',
])

function titleCaseWord(word: string): string {
  if (!word) return word
  if (word.length <= 2 && word === word.toUpperCase()) return word
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/** Build a short sidebar title (about 3–4 words) from the first user prompt. */
export function summarizeChatTitle(text: string, maxWords = 4): string {
  const cleaned = text
    .replace(/[\r\n]+/g, ' ')
    .replace(/[?!.,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return ''

  const tokens = cleaned.split(' ').filter(Boolean)
  const content = tokens.filter((w) => !STOP.has(w.toLowerCase()))
  const pick = (content.length >= 2 ? content : tokens).slice(0, maxWords)
  const title = pick.map(titleCaseWord).join(' ').trim()
  return title.slice(0, 48) || cleaned.slice(0, 36)
}

/** True when the name still looks like a raw prompt copy / default placeholder. */
export function isPlaceholderChatName(name: string | null | undefined, prompt?: string): boolean {
  const n = (name ?? '').trim()
  if (!n) return true
  const lower = n.toLowerCase()
  if (lower === 'neuer chat' || lower === 'new chat' || lower === 'untitled' || lower === 'unbenannt') {
    return true
  }
  if (prompt && n === prompt.slice(0, n.length) && prompt.length > 40) return true
  if (prompt && n === prompt.slice(0, 40)) return true
  return false
}
