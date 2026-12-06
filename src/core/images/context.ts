/**
 * What a picture should be about, read from the article around the cursor: the passage to
 * describe, the article's title, and a few words to search photo sites with.
 */
import { stripSpins } from '../spintax/convert'

export interface ImageContext {
  /** the selection, or the paragraph the cursor is in (with spins set to their first option) */
  passage: string
  title: string
  /** words to start a photo search with */
  query: string
}

const plain = (s: string): string =>
  stripSpins(s, 'first')
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, ' ')
    .replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, '$1')
    .replace(/[*_`~>#]+/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim()

/** a short search: up to five words, letters and digits only */
export function searchWords(s: string, max = 5): string {
  return plain(s)
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, max)
    .join(' ')
}

export function imageContext(
  text: string,
  sel: { from: number; to: number },
  opts: { keyword?: string; fallbackTitle?: string } = {}
): ImageContext {
  const titleLine = /^#\s+(.+)$/m.exec(text)?.[1]
  const title = plain(titleLine ?? '') || opts.fallbackTitle || ''

  let passage: string
  let selected = ''
  if (sel.to > sel.from) {
    selected = text.slice(sel.from, sel.to)
    passage = plain(selected)
  } else {
    // the paragraph around the cursor; a heading or a short line takes the next paragraph too
    const paras: Array<{ from: number; to: number }> = []
    const re = /\n\s*\n/g
    let start = 0
    for (let m = re.exec(text); m; m = re.exec(text)) {
      paras.push({ from: start, to: m.index })
      start = m.index + m[0].length
    }
    paras.push({ from: start, to: text.length })
    let i = paras.findIndex((p) => sel.from <= p.to)
    if (i < 0) i = paras.length - 1
    const at = (k: number): string => {
      const p = paras[k]
      return p ? text.slice(p.from, p.to) : ''
    }
    passage = plain(at(i))
    if (passage.length < 80 || /^\s*#/.test(at(i))) passage = plain(`${at(i)}\n${at(i + 1)}`)
  }
  passage = passage.slice(0, 4000)

  // the nearest heading above the cursor says what this part of the article is about
  const before = text.slice(0, sel.from)
  const headings = [...before.matchAll(/^#{2,6}\s+(.+)$/gm)]
  const heading = headings.length ? (headings[headings.length - 1]?.[1] ?? '') : ''
  const short = selected && plain(selected).split(/\s+/).length <= 6 ? selected : ''
  const query =
    searchWords(short) ||
    searchWords(opts.keyword ?? '') ||
    searchWords(heading) ||
    searchWords(title)

  return { passage, title, query }
}
