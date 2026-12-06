import type { TextRange } from '../seo/types'

/**
 * Finding the matched wording inside the article, so it can be highlighted.
 *
 * The services quote the matching text in their own way (curly or straight quotes, an "..."
 * at either end, markup), so the search ignores differences in spacing, quote style and case.
 */

const MIN_WORDS = 3

const SINGLE = `['’‘ʼ]`
const DOUBLE = `["“”]`

function escapeWord(w: string): string {
  return w
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/['’‘ʼ]/g, SINGLE)
    .replace(/["“”]/g, DOUBLE)
}

/** Strips the "..." and tags services put around a quote, and trims it. */
export function cleanPiece(s: string): string {
  return s
    .replace(/<[^>]+>/g, ' ')
    .replace(/^[\s.…]+|[\s.…]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Where `phrase` first occurs in `text`, or null (also null for a very short phrase). */
export function findPhrase(text: string, phrase: string): TextRange | null {
  const words = cleanPiece(phrase).split(' ').filter(Boolean)
  if (words.length < MIN_WORDS) return null
  let re: RegExp
  try {
    re = new RegExp(words.map(escapeWord).join('\\s+'), 'i')
  } catch {
    return null
  }
  const m = re.exec(text)
  return m ? { from: m.index, to: m.index + m[0].length } : null
}

/** Splits what a service called "the matched text" into separate quotes. */
export function splitMatched(raw: string): string[] {
  return raw
    .split(/\s*…\s*|\s*\.\.\.\s*|\r?\n+|<br\s*\/?>/i)
    .map(cleanPiece)
    .filter((p) => p.split(' ').length >= MIN_WORDS)
}

/** Ranges of `text` covered by any of the pieces, sorted and merged. */
export function matchRanges(text: string, pieces: string[]): TextRange[] {
  const found: TextRange[] = []
  for (const p of pieces) {
    const r = findPhrase(text, p)
    if (r) found.push(r)
  }
  found.sort((a, b) => a.from - b.from || a.to - b.to)
  const out: TextRange[] = []
  for (const r of found) {
    const last = out[out.length - 1]
    if (last && r.from <= last.to) last.to = Math.max(last.to, r.to)
    else out.push({ ...r })
  }
  return out
}

/** Cuts `text` into plain and highlighted parts, for showing. */
export function segments(text: string, ranges: TextRange[]): Array<{ text: string; hit: boolean }> {
  const out: Array<{ text: string; hit: boolean }> = []
  let at = 0
  for (const r of ranges) {
    if (r.from > at) out.push({ text: text.slice(at, r.from), hit: false })
    out.push({ text: text.slice(r.from, r.to), hit: true })
    at = r.to
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false })
  return out
}
