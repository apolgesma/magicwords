const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu

/** 1,234 / 12,345,678 / 1.2e+30 for very large counts */
export function formatCount(n: bigint): string {
  if (n < 1_000_000_000_000_000n) return n.toLocaleString('en-US')
  const s = n.toString()
  return `${s[0]}.${s.slice(1, 3)}e+${s.length - 1}`
}

export function titleFromName(name: string): string {
  return name.replace(/^(.+)\.[^.]+$/, '$1') || 'Untitled'
}

export interface WordAt {
  from: number
  to: number
  word: string
}

export function wordAt(text: string, pos: number): WordAt | null {
  for (const m of text.matchAll(WORD)) {
    const from = m.index as number
    const to = from + m[0].length
    if (pos >= from && pos <= to) return { from, to, word: m[0] }
    if (from > pos) break
  }
  return null
}

export interface MisspelledRange {
  from: number
  to: number
}

/** Every word in the text with its position. */
export function wordsWithRanges(text: string): Array<{ word: string; from: number; to: number }> {
  return Array.from(text.matchAll(WORD), (m) => ({
    word: m[0],
    from: m.index as number,
    to: (m.index as number) + m[0].length
  }))
}

export interface Selection {
  from: number
  to: number
  text: string
}

/** What the synonyms panel is about: the word to look up and the range a replacement goes in. */
export interface Target {
  word: string
  from: number
  to: number
}

/** The selected word or short phrase, or the word at the cursor. */
export function computeTarget(text: string, sel: Selection): Target | null {
  if (sel.from !== sel.to) {
    const t = sel.text.trim()
    if (!t || t.length > 80 || t.includes('\n') || t.split(/\s+/).length > 6) return null
    const lead = sel.text.length - sel.text.trimStart().length
    return { word: t, from: sel.from + lead, to: sel.from + lead + t.length }
  }
  const w = wordAt(text, sel.from)
  return w ? { word: w.word, from: w.from, to: w.to } : null
}

export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  ms: number
): ((...args: A) => void) & { cancel(): void } {
  let t: ReturnType<typeof setTimeout> | undefined
  const d = (...args: A): void => {
    clearTimeout(t)
    t = setTimeout(() => fn(...args), ms)
  }
  d.cancel = () => clearTimeout(t)
  return d
}
