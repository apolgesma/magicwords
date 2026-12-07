/**
 * Rewriting a whole article: the article is sent in parts (see chunkText), and the writer
 * accepts or keeps each rewritten part. These helpers put the accepted parts back together.
 */

export interface RewritePart {
  /** [from, to) of this part in the article as it was sent */
  from: number
  to: number
  /** the part as it was sent */
  original: string
  /** the rewritten part; null when this part could not be rewritten */
  result: string | null
  warnings: string[]
  /** why this part has no result: the AI's answer was unusable, or the job stopped first */
  problem?: string
}

/** Keep the original's surrounding whitespace, so paragraphs stay separated as before. */
function keepSpacing(original: string, result: string): string {
  const lead = /^\s*/.exec(original)?.[0] ?? ''
  const trail = /\s*$/.exec(original)?.[0] ?? ''
  return lead + result.trim() + trail
}

/**
 * The article with the accepted parts replaced. Parts not accepted (or without a result) keep
 * the article's own text. Text between parts is kept as it is.
 */
export function assembleRewrite(
  text: string,
  parts: readonly RewritePart[],
  accepted: ReadonlySet<number>
): string {
  let out = ''
  let cursor = 0
  const ordered = parts.map((p, i) => ({ p, i })).sort((a, b) => a.p.from - b.p.from)
  for (const { p, i } of ordered) {
    if (p.from < cursor || p.to > text.length) continue // overlapping or stale: leave it alone
    out += text.slice(cursor, p.from)
    const own = text.slice(p.from, p.to)
    out += accepted.has(i) && p.result !== null ? keepSpacing(own, p.result) : own
    cursor = p.to
  }
  return out + text.slice(cursor)
}

/** The indexes of the parts that have a result: the ones accepted by default. */
export function usableParts(parts: readonly RewritePart[]): Set<number> {
  const s = new Set<number>()
  parts.forEach((p, i) => {
    if (p.result !== null) s.add(i)
  })
  return s
}
