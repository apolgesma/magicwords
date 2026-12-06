import type { Node, SpinNode } from './parse'
import { createRng, type Rng } from './rng'
import { containsPhrase } from './phrases'

/** Number of distinct choice combinations in the spintax (what MAR reports as "variants"). */
export function countVariants(nodes: Node[]): bigint {
  let total = 1n
  for (const n of nodes) {
    if (n.type === 'spin') {
      let sum = 0n
      for (const opt of n.options) sum += countVariants(opt)
      total *= sum
    }
  }
  return total
}

/** One random version. */
export function generateOne(nodes: Node[], rng: Rng): string {
  let out = ''
  for (const n of nodes) {
    if (n.type === 'text') out += n.value
    else out += generateOne(n.options[rng.int(n.options.length)] as Node[], rng)
  }
  return out
}

export interface GenerateOptions {
  seed?: number | string
  /** Keep every returned version different from the others. Default true. */
  unique?: boolean
  /** Phrases that must appear in every returned version (case-insensitive, whole words). */
  required?: string[]
  /** Any other rule a version must pass (for example: at least 30% different from the original). */
  accept?: (version: string) => boolean
  /** Give up after this many random draws. Default: count * 30 + 200. */
  maxAttempts?: number
}

export interface GenerateResult {
  versions: string[]
  attempts: number
  /** Draws thrown away because they were duplicates or missed a required phrase. */
  rejected: number
  /** True if fewer versions than requested could be produced. */
  exhausted: boolean
}

const ENUMERATE_LIMIT = 5000n

function enumerate(nodes: Node[]): string[] {
  let results: string[] = ['']
  for (const n of nodes) {
    if (n.type === 'text') {
      results = results.map((r) => r + n.value)
    } else {
      const parts: string[] = []
      for (const opt of (n as SpinNode).options) parts.push(...enumerate(opt))
      const next: string[] = []
      for (const r of results) for (const p of parts) next.push(r + p)
      results = next
    }
  }
  return results
}

function shuffle<T>(arr: T[], rng: Rng): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng.int(i + 1)
    ;[arr[i], arr[j]] = [arr[j] as T, arr[i] as T]
  }
  return arr
}

/** Generate up to `count` versions. */
export function generateMany(
  nodes: Node[],
  count: number,
  opts: GenerateOptions = {}
): GenerateResult {
  const rng = createRng(opts.seed ?? Date.now())
  const unique = opts.unique ?? true
  const required = opts.required ?? []
  const ok = (s: string): boolean =>
    required.every((p) => containsPhrase(s, p)) && (opts.accept ? opts.accept(s) : true)
  const total = countVariants(nodes)

  // Small spaces: enumerate everything so we can guarantee all distinct versions are found.
  if (unique && total <= ENUMERATE_LIMIT) {
    const all = [...new Set(enumerate(nodes))]
    const good = shuffle(all.filter(ok), rng)
    return {
      versions: good.slice(0, count),
      attempts: Number(total),
      rejected: Number(total) - good.length,
      exhausted: good.length < count
    }
  }

  const maxAttempts = opts.maxAttempts ?? count * 30 + 200
  const versions: string[] = []
  const seen = new Set<string>()
  let attempts = 0
  let rejected = 0
  while (versions.length < count && attempts < maxAttempts) {
    attempts++
    const v = generateOne(nodes, rng)
    if ((unique && seen.has(v)) || !ok(v)) {
      rejected++
      continue
    }
    seen.add(v)
    versions.push(v)
  }
  return { versions, attempts, rejected, exhausted: versions.length < count }
}
