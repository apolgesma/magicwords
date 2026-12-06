import { escapeText, parse, type Node, type SpinNode } from './parse'
import { findPhraseRanges } from './phrases'
import { stripSpins } from './convert'
import { matchCase } from './case'

/**
 * Editing operations on spintax source text. Every function returns new text and never
 * mutates its input. Unclosed groups (`{a|b` with no `}`) are ignored: they are reported
 * by `validate` and left for the user to fix.
 */

export interface EditResult {
  text: string
  /** the spin group that was created or changed, so the UI can keep it selected */
  selStart: number
  selEnd: number
}

/** A closed group with the source range of each of its options. */
export interface SpinInfo {
  start: number
  end: number
  /** raw source of each option, exactly as written (escapes and nested groups included) */
  options: string[]
  /** [start, end) of each option in the full text */
  ranges: Array<[number, number]>
  /** nesting depth, 0 = top level */
  depth: number
}

function isClosed(text: string, spin: SpinNode): boolean {
  if (text[spin.end - 1] !== '}') return false
  let backslashes = 0
  for (let i = spin.end - 2; i >= 0 && text[i] === '\\'; i--) backslashes++
  return backslashes % 2 === 0
}

function describe(text: string, spin: SpinNode, depth: number): SpinInfo {
  const ranges: Array<[number, number]> = []
  let level = 0
  let from = spin.start + 1
  const last = spin.end - 1
  for (let i = from; i < last; i++) {
    const c = text[i] as string
    if (c === '\\') i++
    else if (c === '{') level++
    else if (c === '}') level--
    else if (c === '|' && level === 0) {
      ranges.push([from, i])
      from = i + 1
    }
  }
  ranges.push([from, last])
  return {
    start: spin.start,
    end: spin.end,
    options: ranges.map(([s, e]) => text.slice(s, e)),
    ranges,
    depth
  }
}

/** All closed spin groups, outermost first. */
export function listSpins(text: string): SpinInfo[] {
  const out: SpinInfo[] = []
  const walk = (nodes: Node[], depth: number): void => {
    for (const n of nodes) {
      if (n.type !== 'spin') continue
      if (isClosed(text, n)) out.push(describe(text, n, depth))
      for (const o of n.options) walk(o, depth + 1)
    }
  }
  walk(parse(text).nodes, 0)
  return out
}

/** The innermost closed group that contains [start, end]. */
export function spinContaining(text: string, start: number, end = start): SpinInfo | null {
  let best: SpinInfo | null = null
  for (const s of listSpins(text)) {
    if (s.start <= start && s.end >= end && (!best || s.depth > best.depth)) best = s
  }
  return best
}

/** Same as `spinContaining`, but a cursor sitting just outside the braces does not count. */
export function spinAt(text: string, pos: number): SpinInfo | null {
  const s = spinContaining(text, pos)
  return s && s.start < pos && s.end > pos ? s : null
}

/** Trimmed [start, end) of an option, so " big " and "big" count as the same selection. */
function trimmedRange(text: string, [s, e]: [number, number]): [number, number] {
  while (s < e && /\s/.test(text[s] as string)) s++
  while (e > s && /\s/.test(text[e - 1] as string)) e--
  return [s, e]
}

/**
 * Which group does a selection belong to?
 *  - the selection is exactly a group           -> that group
 *  - the selection is exactly one option of one -> that group
 *  - otherwise                                  -> none (a new nested group will be made)
 */
function targetGroup(text: string, start: number, end: number): SpinInfo | null {
  const exact = listSpins(text).find((s) => s.start === start && s.end === end)
  if (exact) return exact
  const inner = spinContaining(text, start, end)
  if (!inner) return null
  for (const r of inner.ranges) {
    const [ts, te] = trimmedRange(text, r)
    if (ts === start && te === end) return inner
  }
  return null
}

function plain(optionSource: string): string {
  return stripSpins(optionSource).trim()
}

function rebuild(text: string, spin: SpinInfo, options: string[]): EditResult {
  const group = options.length === 1 ? (options[0] as string) : `{${options.join('|')}}`
  return {
    text: text.slice(0, spin.start) + group + text.slice(spin.end),
    selStart: spin.start,
    selEnd: spin.start + group.length
  }
}

function addOptions(options: string[], alternatives: string[]): string[] {
  const out = [...options]
  const have = new Set(out.map((o) => plain(o).toLowerCase()))
  for (const a of alternatives) {
    const t = a.trim()
    if (t && !have.has(t.toLowerCase())) {
      have.add(t.toLowerCase())
      out.push(escapeText(t, true))
    }
  }
  return out
}

/**
 * Add alternatives for the selected text.
 * - selection is a whole group or a whole option -> alternatives join that group
 * - otherwise the selection becomes a new group {selected|alt1|alt2}, nested if it sits inside one
 */
export function addAlternatives(
  text: string,
  start: number,
  end: number,
  alternatives: string[]
): EditResult {
  const target = targetGroup(text, start, end)
  if (target) return rebuild(text, target, addOptions(target.options, alternatives))
  const options = addOptions([escapeText(text.slice(start, end), true)], alternatives)
  const group = options.length === 1 ? (options[0] as string) : `{${options.join('|')}}`
  // inside an existing group the original text must be escaped for that context, which
  // escapeText(…, true) already did; at top level a literal "|" needs no escape but is harmless
  return {
    text: text.slice(0, start) + group + text.slice(end),
    selStart: start,
    selEnd: start + group.length
  }
}

/** Kept for callers that only need the simple case. */
export function wrapSelection(
  text: string,
  start: number,
  end: number,
  alternatives: string[]
): EditResult {
  return addAlternatives(text, start, end, alternatives)
}

/** Options (plain text) of the group the selection belongs to, for showing check marks. */
export function currentOptions(
  text: string,
  start: number,
  end: number
): { start: number; end: number; options: string[] } | null {
  const t = targetGroup(text, start, end)
  return t ? { start: t.start, end: t.end, options: t.options.map(plain) } : null
}

/**
 * Click-to-toggle used by the fast-spin popup: adds the alternative if the group does not
 * have it, removes it if it does. The first option (the original wording) is never removed.
 */
export function toggleAlternative(
  text: string,
  start: number,
  end: number,
  alt: string
): EditResult {
  const target = targetGroup(text, start, end)
  const key = alt.trim().toLowerCase()
  if (target) {
    const idx = target.options.findIndex((o) => plain(o).toLowerCase() === key)
    if (idx === 0) return { text, selStart: target.start, selEnd: target.end }
    if (idx > 0) {
      const next = target.options.filter((_, i) => i !== idx)
      return rebuild(text, target, next)
    }
  }
  return addAlternatives(text, start, end, [alt])
}

/** Remove the group at `pos`, keeping its first option (the original wording). */
export function unspinAt(text: string, pos: number): EditResult | null {
  const s = spinContaining(text, pos)
  if (!s) return null
  const first = s.options[0] as string
  return {
    text: text.slice(0, s.start) + first + text.slice(s.end),
    selStart: s.start,
    selEnd: s.start + first.length
  }
}

/** Remove only the option under `pos`. A group left with one option is unwrapped. */
export function removeOptionAt(text: string, pos: number): EditResult | null {
  const s = spinContaining(text, pos)
  if (!s) return null
  const idx = s.ranges.findIndex(([a, b]) => pos >= a && pos <= b)
  if (idx < 0 || s.options.length === 1) return unspinAt(text, pos)
  return rebuild(
    text,
    s,
    s.options.filter((_, i) => i !== idx)
  )
}

/**
 * "Replace All": apply the spin group at [start, end) to every other occurrence of its
 * first option's text. Occurrences inside existing groups, and protected phrases, are skipped.
 */
export function replaceAllSpin(
  text: string,
  start: number,
  end: number,
  opts: { protectedPhrases?: string[] } = {}
): { text: string; replaced: number } {
  const group = listSpins(text).find((s) => s.start === start && s.end === end)
  if (!group) return { text, replaced: 0 }
  const base = plain(group.options[0] as string)
  if (!base) return { text, replaced: 0 }
  const alts = group.options.slice(1)
  if (alts.length === 0) return { text, replaced: 0 }

  const spins = listSpins(text)
  const inSpin = (s: number, e: number): boolean => spins.some((g) => s < g.end && e > g.start)
  const protectedRanges = findPhraseRanges(text, opts.protectedPhrases ?? [])
  const blockedByProtection = (s: number, e: number): boolean =>
    protectedRanges.some((r) => s < r.end && e > r.start)

  const hits = findPhraseRanges(text, [base]).filter(
    (r) => !inSpin(r.start, r.end) && !blockedByProtection(r.start, r.end)
  )
  let out = text
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i] as { start: number; end: number }
    const matched = text.slice(h.start, h.end)
    const options = [escapeText(matched, true), ...alts.map((a) => matchCase(matched, a))]
    out = out.slice(0, h.start) + `{${options.join('|')}}` + out.slice(h.end)
  }
  return { text: out, replaced: hits.length }
}
