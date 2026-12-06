import { findPhraseRanges } from '../spintax/phrases'
import { listSpins } from '../spintax/edit'
import { escapeText } from '../spintax/parse'
import { matchCase } from '../spintax/case'
import type { SpinItem } from './parse'

/**
 * Turning Claude's suggestions into spins, safely.
 *
 * Claude never rewrites the article. It proposes, for exact phrases, a few alternatives. This
 * module finds each phrase in the text and wraps it as {phrase|alt|alt}. So, by construction:
 *   - the original wording stays the first option of every spin;
 *   - nothing outside the chosen phrases changes;
 *   - protected words are never replaced, and never dropped from an alternative;
 *   - headings, code, links and text that is already spun are left alone.
 */

export interface PlannedSpin {
  id: number
  /** [start, end) of the phrase in the text */
  start: number
  end: number
  original: string
  alternatives: string[]
}

export interface SkippedSpin {
  original: string
  reason: 'not-found' | 'protected' | 'no-alternatives' | 'unsafe-text'
}

export interface SpinPlan {
  spins: PlannedSpin[]
  skipped: SkippedSpin[]
}

const WORD_CHAR = /[\p{L}\p{N}]/u

/** Ranges that must never be spun: existing spins, headings, code, link targets. */
function blockedRanges(text: string): Array<[number, number]> {
  const blocked: Array<[number, number]> = listSpins(text)
    .filter((s) => s.depth === 0)
    .map((s) => [s.start, s.end] as [number, number])
  // an unclosed "{" makes the rest of the text unsafe to edit
  const open = text.search(/(?<!\\)\{/)
  if (open >= 0 && !blocked.some(([a, b]) => open >= a && open < b))
    blocked.push([open, text.length])

  let offset = 0
  let inFence = false
  for (const line of text.split('\n')) {
    const end = offset + line.length
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      blocked.push([offset, end])
    } else if (inFence || /^\s{0,3}#{1,6}\s/.test(line) || /^\s*\|/.test(line)) {
      blocked.push([offset, end])
    }
    offset = end + 1
  }
  for (const m of text.matchAll(/!?\[[^\]\n]*\]\([^)\n]*\)|https?:\/\/\S+/g)) {
    blocked.push([m.index as number, (m.index as number) + m[0].length])
  }
  return blocked
}

const overlaps = (ranges: Array<[number, number]>, s: number, e: number): boolean =>
  ranges.some(([a, b]) => s < b && e > a)

function atWordBoundaries(text: string, s: number, e: number): boolean {
  const before = s > 0 ? (text[s - 1] as string) : ''
  const after = e < text.length ? (text[e] as string) : ''
  const first = text[s] as string
  const last = text[e - 1] as string
  if (before && WORD_CHAR.test(before) && WORD_CHAR.test(first)) return false
  if (after && WORD_CHAR.test(after) && WORD_CHAR.test(last)) return false
  return true
}

function cleanAlternatives(original: string, alts: string[]): string[] {
  const seen = new Set([original.toLowerCase()])
  const out: string[] = []
  for (const a of alts) {
    const t = a
      .replace(/[\r\n]+/g, ' ')
      .replace(/[{}|\\]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!t || t.length > Math.max(60, original.length * 4)) continue
    const k = t.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    out.push(t)
    if (out.length >= 4) break
  }
  return out
}

/**
 * Decide where each suggestion goes. Suggestions are placed in the order given, each at the
 * first suitable place not yet used. Nothing is changed yet: show the plan, let the user
 * untick items, then call `applyPlan`.
 */
export function planSpins(
  text: string,
  items: SpinItem[],
  protectedPhrases: string[] = [],
  opts: { range?: [number, number] } = {}
): SpinPlan {
  const blocked = blockedRanges(text)
  const protectedRanges = findPhraseRanges(text, protectedPhrases).map(
    (r) => [r.start, r.end] as [number, number]
  )
  const lowerProtected = protectedPhrases.map((p) => p.trim().toLowerCase()).filter(Boolean)
  const used: Array<[number, number]> = []
  const spins: PlannedSpin[] = []
  const skipped: SkippedSpin[] = []
  const hay = text.toLowerCase()

  for (const item of items) {
    const original = item.original
    if (/[{}\\|\n]/.test(original) || original.length < 2) {
      skipped.push({ original, reason: 'unsafe-text' })
      continue
    }
    let alts = cleanAlternatives(original, item.alternatives)
    // a protected word inside the phrase must survive in every alternative
    const keep = lowerProtected.filter((p) => original.toLowerCase().includes(p))
    if (keep.length > 0) alts = alts.filter((a) => keep.every((p) => a.toLowerCase().includes(p)))
    if (alts.length === 0) {
      skipped.push({ original, reason: keep.length > 0 ? 'protected' : 'no-alternatives' })
      continue
    }

    let found = -1
    const needle = original.toLowerCase()
    for (let from = 0; ;) {
      const idx = hay.indexOf(needle, from)
      if (idx < 0) break
      const end = idx + needle.length
      const exact = text.slice(idx, end) === original
      const ok =
        (!opts.range || (idx >= opts.range[0] && end <= opts.range[1])) &&
        atWordBoundaries(text, idx, end) &&
        !overlaps(blocked, idx, end) &&
        !overlaps(used, idx, end) &&
        // a protected phrase may be part of the match only if every alternative keeps it
        (keep.length > 0 || !overlaps(protectedRanges, idx, end))
      if (ok && (exact || found < 0)) {
        found = idx
        if (exact) break // prefer an exact-case match; otherwise settle for the first fit
      }
      from = idx + 1
    }
    if (found < 0) {
      skipped.push({ original, reason: 'not-found' })
      continue
    }
    const end = found + original.length
    used.push([found, end])
    const matched = text.slice(found, end)
    // capitalise like the text it replaces ("Quick" at the start of a sentence), not like the suggestion
    const finalAlts = [...new Set(alts.map((a) => matchCase(matched, a)))].filter(
      (a) => a.toLowerCase() !== matched.toLowerCase()
    )
    spins.push({ id: spins.length, start: found, end, original: matched, alternatives: finalAlts })
  }
  spins.sort((a, b) => a.start - b.start)
  spins.forEach((s, i) => (s.id = i))
  return { spins, skipped }
}

/** Apply the chosen spins (all of them by default). Positions come from `planSpins` on the same text. */
export function applyPlan(text: string, plan: SpinPlan, accepted?: ReadonlySet<number>): string {
  let out = text
  for (const s of [...plan.spins].sort((a, b) => b.start - a.start)) {
    if (accepted && !accepted.has(s.id)) continue
    const group = `{${[s.original, ...s.alternatives].map((o) => escapeText(o, true)).join('|')}}`
    out = out.slice(0, s.start) + group + out.slice(s.end)
  }
  return out
}

/** Join the plans made for different parts of one text (their positions already refer to the whole text). */
export function mergePlans(plans: SpinPlan[]): SpinPlan {
  const spins = plans.flatMap((p) => p.spins).sort((a, b) => a.start - b.start)
  spins.forEach((s, i) => (s.id = i))
  return { spins, skipped: plans.flatMap((p) => p.skipped) }
}
