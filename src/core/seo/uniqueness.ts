import { sentenceRanges, wordList, type SentenceRange } from '../text/readability'

/**
 * Local similarity measures, no internet needed. Text is cut into overlapping runs of `k`
 * words ("shingles"). Copied text shares many shingles; a rewrite breaks them up.
 *
 * This only compares texts you give it (the original, other versions, your saved articles).
 * It cannot tell you whether something exists elsewhere on the web: that needs the paid
 * plagiarism check in Phase 5.
 */

export const DEFAULT_K = 5

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function normalizedWords(text: string): string[] {
  return wordList(text).map((w) => w.toLowerCase().replace(/’/g, "'"))
}

/** Hashed k-word shingles. Text shorter than k words becomes a single shingle. */
export function shingles(text: string, k = DEFAULT_K): Set<number> {
  const words = normalizedWords(text)
  const out = new Set<number>()
  if (words.length === 0) return out
  const size = Math.min(k, words.length)
  for (let i = 0; i + size <= words.length; i++) {
    out.add(hash(words.slice(i, i + size).join(' ')))
  }
  return out
}

/** Share of `a` that also appears in `b`, 0-1. */
export function containment(a: Set<number>, b: Set<number>): number {
  if (a.size === 0) return 0
  let both = 0
  for (const x of a) if (b.has(x)) both++
  return both / a.size
}

/** Overlap of two texts relative to their combined size, 0-1. */
export function jaccard(a: Set<number>, b: Set<number>): number {
  if (a.size === 0 && b.size === 0) return 1
  let both = 0
  const [small, big] = a.size <= b.size ? [a, b] : [b, a]
  for (const x of small) if (big.has(x)) both++
  return both / (a.size + b.size - both)
}

/** How much of `version` is new compared with `reference`: 0 (identical) to 100 (nothing shared). */
export function uniqueness(version: string, reference: string, k = DEFAULT_K): number {
  const v = shingles(version, k)
  if (v.size === 0) return 100
  return Math.round((1 - containment(v, shingles(reference, k))) * 1000) / 10
}

/**
 * Sentences of `version` that mostly repeat `reference`: at least `threshold` of the
 * sentence's word runs also occur there. Sentences shorter than `k` words are skipped.
 */
export function similarSentences(
  version: string,
  reference: string,
  opts: { k?: number; threshold?: number } = {}
): SentenceRange[] {
  const k = opts.k ?? 4
  const threshold = opts.threshold ?? 0.6
  const ref = shingles(reference, k)
  return sentenceRanges(version).filter((s) => {
    if (wordList(s.text).length < k + 1) return false
    return containment(shingles(s.text, k), ref) >= threshold
  })
}

export interface NamedText {
  name: string
  text: string
}

export interface UniquenessOptions {
  /** a version is "too similar to the original" below this many percent new (default 30) */
  minUniqueness?: number
  /** two versions are "alike" at this overlap or more, 0-1 (default 0.85) */
  pairThreshold?: number
  /** saved articles to compare against */
  library?: NamedText[]
  /** a version matches a saved article at this overlap or more, 0-1 (default 0.5) */
  libraryThreshold?: number
  /** compare at most this many versions against each other (default 200) */
  maxPairwise?: number
  k?: number
}

export interface UniquenessReport {
  versions: number
  /** percent of each version's wording that is new compared with the original */
  average: number
  lowest: number
  /** indices (0-based) of versions that fall below the minimum */
  tooSimilarToOriginal: number[]
  /** how many pairs of versions are alike, and the first few */
  similarPairs: { count: number; examples: Array<{ a: number; b: number; similarity: number }> }
  /** versions that repeat a saved article */
  libraryMatches: Array<{ version: number; article: string; overlap: number }>
  /** pairs were only checked among the first N versions */
  pairwiseLimitedTo: number | null
}

export function uniquenessReport(
  original: string,
  versions: string[],
  opts: UniquenessOptions = {}
): UniquenessReport {
  const k = opts.k ?? DEFAULT_K
  const min = opts.minUniqueness ?? 30
  const pairThreshold = opts.pairThreshold ?? 0.85
  const libThreshold = opts.libraryThreshold ?? 0.5
  const maxPairwise = opts.maxPairwise ?? 200

  const origSet = shingles(original, k)
  const sets = versions.map((v) => shingles(v, k))
  const uniq = sets.map((v) => (v.size === 0 ? 100 : (1 - containment(v, origSet)) * 100))

  const examples: Array<{ a: number; b: number; similarity: number }> = []
  let pairCount = 0
  const n = Math.min(sets.length, maxPairwise)
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const sim = jaccard(sets[i] as Set<number>, sets[j] as Set<number>)
      if (sim >= pairThreshold) {
        pairCount++
        if (examples.length < 10)
          examples.push({ a: i, b: j, similarity: Math.round(sim * 1000) / 1000 })
      }
    }
  }

  const libraryMatches: UniquenessReport['libraryMatches'] = []
  for (const article of opts.library ?? []) {
    const ref = shingles(article.text, k)
    sets.forEach((v, i) => {
      const overlap = containment(v, ref)
      if (overlap >= libThreshold)
        libraryMatches.push({
          version: i,
          article: article.name,
          overlap: Math.round(overlap * 1000) / 1000
        })
    })
  }

  return {
    versions: versions.length,
    average:
      uniq.length === 0 ? 0 : Math.round((uniq.reduce((a, b) => a + b, 0) / uniq.length) * 10) / 10,
    lowest: uniq.length === 0 ? 0 : Math.round(Math.min(...uniq) * 10) / 10,
    tooSimilarToOriginal: uniq.map((u, i) => (u < min ? i : -1)).filter((i) => i >= 0),
    similarPairs: { count: pairCount, examples },
    libraryMatches,
    pairwiseLimitedTo: sets.length > maxPairwise ? maxPairwise : null
  }
}
