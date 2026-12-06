import { findPhraseRanges } from './phrases'
import { parse } from './parse'
import { addressRanges } from '../text/markdown'

/** Words too common to be worth highlighting in fast-spin mode. */
export const STOP_WORDS = new Set(
  (
    'a an the and or but nor so yet of to in on at by for with from as into onto over under up down out off ' +
    'is are was were be been being am do does did have has had will would shall should can could may might must ' +
    'it its this that these those there here he she they we you i me my your our their his her him them us ' +
    'not no yes if then than too very also just only'
  ).split(' ')
)

export interface SpinnableRange {
  start: number
  end: number
}

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu
const SPACE_ONLY = /^[^\S\r\n]+$/

export interface ScanOptions {
  /** longest phrase to try, in words (default 4) */
  maxWords?: number
  protectedPhrases?: string[]
  /** leave text that is already inside a spin group alone (default true) */
  skipInsideSpins?: boolean
  stopWords?: Set<string>
}

/**
 * Find the words and phrases in `text` that have alternatives, for fast-spin mode.
 * `hasSynonyms` is asked about lower-case phrases ("take care"); the longest match wins.
 */
export function scanSpinnable(
  text: string,
  hasSynonyms: (phrase: string) => boolean,
  opts: ScanOptions = {}
): SpinnableRange[] {
  const maxWords = opts.maxWords ?? 4
  const stop = opts.stopWords ?? STOP_WORDS

  const blocked: Array<[number, number]> = []
  if (opts.skipInsideSpins ?? true) {
    for (const n of parse(text).nodes) if (n.type === 'spin') blocked.push([n.start, n.end])
  }
  for (const r of findPhraseRanges(text, opts.protectedPhrases ?? [])) {
    blocked.push([r.start, r.end])
  }
  // a word inside a link or image address is part of the address, not of the text
  blocked.push(...addressRanges(text))
  const isBlocked = (s: number, e: number): boolean => blocked.some(([bs, be]) => s < be && e > bs)

  const toks: Array<{ text: string; start: number; end: number }> = []
  for (const m of text.matchAll(WORD)) {
    const start = m.index as number
    const end = start + m[0].length
    if (!isBlocked(start, end))
      toks.push({ text: m[0].toLowerCase().replace(/’/g, "'"), start, end })
  }

  const out: SpinnableRange[] = []
  let i = 0
  while (i < toks.length) {
    let matched = 0
    const longest = Math.min(maxWords, toks.length - i)
    for (let len = longest; len >= 1; len--) {
      // all words of the phrase must be separated by plain spaces only
      let ok = true
      for (let k = i + 1; k < i + len; k++) {
        const a = toks[k - 1] as (typeof toks)[number]
        const b = toks[k] as (typeof toks)[number]
        if (!SPACE_ONLY.test(text.slice(a.end, b.start))) {
          ok = false
          break
        }
      }
      if (!ok) continue
      const words = toks.slice(i, i + len).map((t) => t.text)
      if (len === 1 && (stop.has(words[0] as string) || (words[0] as string).length < 3)) continue
      if (hasSynonyms(words.join(' '))) {
        matched = len
        break
      }
    }
    if (matched > 0) {
      out.push({
        start: (toks[i] as (typeof toks)[number]).start,
        end: (toks[i + matched - 1] as (typeof toks)[number]).end
      })
      i += matched
    } else {
      i++
    }
  }
  return out
}
