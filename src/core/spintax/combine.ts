import { parse, serialize } from './parse'
import { stripSpins } from './convert'
import { listSpins } from './edit'

/** Paragraphs are separated by blank lines. Empty paragraphs are dropped. */
export function splitParagraphs(text: string): string[] {
  return text
    .split(/\r?\n[^\S\r\n]*\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean)
}

function normalize(s: string): string {
  return stripSpins(s).toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Re-escape source text for use as one option of a spin group (literal "|" must be escaped). */
function asOption(source: string): string {
  return serialize(parse(source).nodes, 'braces', true)
}

/** Merge two versions of one paragraph into {a|b}, or add b to a group that already spans a. */
function mergeParagraph(a: string, b: string): string {
  const group = listSpins(a).find((s) => s.start === 0 && s.end === a.length)
  if (group) {
    if (group.options.some((o) => normalize(o) === normalize(b))) return a
    return `{${[...group.options, asOption(b)].join('|')}}`
  }
  if (normalize(a) === normalize(b)) return a
  return `{${asOption(a)}|${asOption(b)}}`
}

/**
 * Combine two articles paragraph by paragraph. Every paragraph that differs becomes a spin
 * group of the alternatives. Call it again with a third article to add more alternatives.
 * Paragraphs that exist in only one article are kept as they are.
 */
export function combineArticles(base: string, other: string): string {
  const a = splitParagraphs(base)
  const b = splitParagraphs(other)
  const out: string[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const pa = a[i]
    const pb = b[i]
    out.push(pa !== undefined && pb !== undefined ? mergeParagraph(pa, pb) : (pa ?? pb ?? ''))
  }
  return out.join('\n\n')
}
