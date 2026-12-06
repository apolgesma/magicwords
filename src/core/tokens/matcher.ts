import { escapeText, parse } from '../spintax/parse'
import { matchCase } from '../spintax/case'
import { findPhraseRanges } from '../spintax/phrases'
import { addressRanges } from '../text/markdown'
import type { AppliedToken, Token } from './types'

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu
const SPACE_ONLY = /^[^\S\r\n]+$/

function norm(w: string): string {
  return w.toLowerCase().replace(/’/g, "'")
}

interface TrieNode {
  next: Map<string, TrieNode>
  token?: Token
}

interface WordTok {
  text: string
  start: number
  end: number
}

function words(text: string): WordTok[] {
  const out: WordTok[] = []
  for (const m of text.matchAll(WORD)) {
    out.push({ text: m[0], start: m.index as number, end: (m.index as number) + m[0].length })
  }
  return out
}

/** Fast phrase lookup for tens of thousands of tokens (word trie, longest match wins). */
export class TokenMatcher {
  private root: TrieNode = { next: new Map() }
  private count = 0

  constructor(tokens: Token[] = []) {
    for (const t of tokens) this.add(t)
  }

  get size(): number {
    return this.count
  }

  add(token: Token): void {
    const ws = words(token.phrase).map((w) => norm(w.text))
    if (ws.length === 0 || token.alternatives.length === 0) return
    let node = this.root
    for (const w of ws) {
      let child = node.next.get(w)
      if (!child) {
        child = { next: new Map() }
        node.next.set(w, child)
      }
      node = child
    }
    if (!node.token) this.count++
    node.token = token
  }

  /**
   * Replace every known phrase with a spin group {phrase|alt1|alt2}.
   *
   * - Text already inside a spin group is left alone (set `skipInsideSpins: false` to override).
   * - Protected phrases are never touched.
   * - The matched text is kept as the first option, so the original wording stays the default.
   */
  apply(
    text: string,
    opts: { protectedPhrases?: string[]; skipInsideSpins?: boolean } = {}
  ): { text: string; applied: AppliedToken[] } {
    const blocked: Array<[number, number]> = []
    if (opts.skipInsideSpins ?? true) {
      for (const n of parse(text).nodes) if (n.type === 'spin') blocked.push([n.start, n.end])
    }
    for (const r of findPhraseRanges(text, opts.protectedPhrases ?? [])) {
      blocked.push([r.start, r.end])
    }
    // a word inside a link or image address is part of the address, not of the text
    blocked.push(...addressRanges(text))
    const isBlocked = (s: number, e: number): boolean =>
      blocked.some(([bs, be]) => s < be && e > bs)

    const toks = words(text).filter((w) => !isBlocked(w.start, w.end))
    // positions in `toks` are only adjacent if the text between them is plain spaces
    const adjacent = (a: WordTok, b: WordTok): boolean =>
      SPACE_ONLY.test(text.slice(a.end, b.start))

    const applied: AppliedToken[] = []
    let out = ''
    let cursor = 0
    let i = 0
    while (i < toks.length) {
      let node: TrieNode | undefined = this.root
      let best: { token: Token; last: number } | null = null
      for (let j = i; j < toks.length; j++) {
        if (j > i && !adjacent(toks[j - 1] as WordTok, toks[j] as WordTok)) break
        node = node.next.get(norm((toks[j] as WordTok).text))
        if (!node) break
        if (node.token) best = { token: node.token, last: j }
      }
      if (best) {
        const start = (toks[i] as WordTok).start
        const end = (toks[best.last] as WordTok).end
        out += text.slice(cursor, start) + spinFor(text.slice(start, end), best.token)
        applied.push({ phrase: best.token.phrase, start, end })
        cursor = end
        i = best.last + 1
      } else {
        i++
      }
    }
    out += text.slice(cursor)
    return { text: out, applied }
  }
}

/** {matched|alt1|alt2} with the alternatives' capitalisation matched to the original. */
export function spinFor(matched: string, token: Token): string {
  const seen = new Set([matched.toLowerCase()])
  const options = [escapeText(matched, true)]
  const curly = matched.includes('’')
  for (const alt of token.alternatives) {
    let adjusted = matchCase(matched, alt)
    if (curly) adjusted = adjusted.replace(/'/g, '’')
    const k = adjusted.toLowerCase()
    if (!seen.has(k)) {
      seen.add(k)
      options.push(escapeText(adjusted, true))
    }
  }
  return options.length === 1 ? escapeText(matched, false) : `{${options.join('|')}}`
}

// re-exported so existing imports keep working
export { matchCase }
