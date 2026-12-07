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
