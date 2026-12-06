/**
 * Whole-word, case-insensitive phrase matching. Used for protected keywords and
 * required-keyword checks.
 */

const WORD_CHAR = /[\p{L}\p{N}]/u

function normalize(s: string): string {
  return s.toLowerCase().replace(/[‘’]/g, "'")
}

export interface PhraseRange {
  start: number
  end: number
  phrase: string
}

/** Find every occurrence of any phrase. Longest phrase wins; ranges never overlap. */
export function findPhraseRanges(text: string, phrases: string[]): PhraseRange[] {
  const hay = normalize(text)
  const clean = [...new Set(phrases.map((p) => normalize(p.trim())).filter(Boolean))].sort(
    (a, b) => b.length - a.length
  )
  const found: PhraseRange[] = []
  for (const p of clean) {
    let from = 0
    for (;;) {
      const idx = hay.indexOf(p, from)
      if (idx < 0) break
      const end = idx + p.length
      const before = idx > 0 ? (hay[idx - 1] as string) : ''
      const after = end < hay.length ? (hay[end] as string) : ''
      if (!(before && WORD_CHAR.test(before)) && !(after && WORD_CHAR.test(after))) {
        found.push({ start: idx, end, phrase: p })
      }
      from = idx + 1
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start))
  const result: PhraseRange[] = []
  let lastEnd = -1
  for (const r of found) {
    if (r.start >= lastEnd) {
      result.push(r)
      lastEnd = r.end
    }
  }
  return result
}

export function containsPhrase(text: string, phrase: string): boolean {
  return findPhraseRanges(text, [phrase]).length > 0
}

export function countPhrase(text: string, phrase: string): number {
  return findPhraseRanges(text, [phrase]).length
}
