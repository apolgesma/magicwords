import { plainWithMap, toSourceRange } from '../spintax/plain'

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Find text that Claude quoted from the article. The quote may differ from the article in
 * spacing or line breaks, and the article may contain spins, so the search is made in the plain
 * wording (the first option of every spin) and mapped back to the editor text.
 *
 * Returns null if the quote is not found, or is found more than once (replacing the wrong one
 * would be worse than doing nothing).
 */
export function locateExcerpt(
  source: string,
  excerpt: string
): { from: number; to: number } | null {
  const needle = excerpt.trim()
  if (needle.length < 8) return null
  const plain = plainWithMap(source)
  const pattern = needle
    .split(/\s+/)
    .map(escapeRegExp)
    .join('\\s+')
    // quotes: accept straight and curly forms interchangeably
    .replace(/['‘’]/g, "['‘’]")
    .replace(/["“”]/g, '["“”]')
  const re = new RegExp(pattern, 'g')
  const hits = [...plain.text.matchAll(re)]
  if (hits.length !== 1) return null
  const m = hits[0] as RegExpMatchArray
  const from = m.index as number
  return toSourceRange(plain, from, from + m[0].length)
}
