function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Find text that the AI quoted from the article. The quote may differ from the article in
 * spacing, line breaks or the style of quote marks.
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
  const pattern = needle
    .split(/\s+/)
    .map(escapeRegExp)
    .join('\\s+')
    // quotes: accept straight and curly forms interchangeably
    .replace(/['‘’]/g, "['‘’]")
    .replace(/["“”]/g, '["“”]')
  const re = new RegExp(pattern, 'g')
  const hits = [...source.matchAll(re)]
  if (hits.length !== 1) return null
  const m = hits[0] as RegExpMatchArray
  const from = m.index as number
  return { from, to: from + m[0].length }
}
