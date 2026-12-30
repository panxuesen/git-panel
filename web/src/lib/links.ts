export type LinkMatch = { text: string; index: number }

const SCHEME = /https?:\/\//gi
const WORD_CHAR = /[A-Za-z0-9_+.-]/
const URL_PUNCTUATION = new Set('-._~:/?#[]@!$&()*+,;=%'.split(''))
const TAIL_PUNCTUATION = new Set('.,;:!?\'"*'.split(''))

function isUrlChar(char: string): boolean {
  const code = char.charCodeAt(0)
  if (code >= 48 && code <= 57) return true
  if (code >= 65 && code <= 90) return true
  if (code >= 97 && code <= 122) return true
  return URL_PUNCTUATION.has(char)
}

function balanced(text: string, open: string, close: string): boolean {
  let depth = 0
  for (const char of text) {
    if (char === open) depth++
    else if (char === close) depth--
  }
  return depth >= 0
}

function trimTail(candidate: string): string {
  let end = candidate.length
  while (end > 0) {
    const char = candidate[end - 1]
    if (TAIL_PUNCTUATION.has(char)) {
      end--
      continue
    }
    if (char === ')' && !balanced(candidate.slice(0, end), '(', ')')) {
      end--
      continue
    }
    if (char === ']' && !balanced(candidate.slice(0, end), '[', ']')) {
      end--
      continue
    }
    break
  }
  return candidate.slice(0, end)
}

export function toHttpUrl(raw: string): string | null {
  const text = (raw || '').trim()
  if (!/^https?:\/\//i.test(text)) return null
  let url: URL
  try {
    url = new URL(text)
  } catch (_) {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (!url.hostname) return null
  return url.href
}

export function findLinks(text: string): LinkMatch[] {
  const links: LinkMatch[] = []
  if (!text) return links
  SCHEME.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = SCHEME.exec(text))) {
    const start = match.index
    if (start > 0 && WORD_CHAR.test(text[start - 1])) continue
    let end = start + match[0].length
    while (end < text.length && isUrlChar(text[end])) end++
    const candidate = trimTail(text.slice(start, end))
    if (!candidate) continue
    if (!toHttpUrl(candidate)) continue
    links.push({ text: candidate, index: start })
    SCHEME.lastIndex = start + candidate.length
  }
  return links
}

export function openHttpUrl(raw: string): boolean {
  const href = toHttpUrl(raw)
  if (!href || typeof window === 'undefined') return false
  window.open(href, '_blank', 'noopener,noreferrer')
  return true
}
