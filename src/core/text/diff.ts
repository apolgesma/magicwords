/**
 * Word-level difference between two texts, for showing "before and after".
 * Concatenating the `same` and `del` parts gives back `a`; `same` and `add` give back `b`.
 */
export type DiffOp = { type: 'same' | 'del' | 'add'; text: string }

/** One step through two token lists: `same` takes one token from each. */
export type DiffStep = DiffOp['type']

/** Most tokens compared per side; beyond this the texts are shown as a plain replacement. */
const MAX_TOKENS = 3000

function tokens(s: string): string[] {
  return s.match(/\s+|[^\s]+/g) ?? []
}

function merge(ops: DiffOp[]): DiffOp[] {
  const out: DiffOp[] = []
  for (const op of ops) {
    const last = out[out.length - 1]
    if (last && last.type === op.type) last.text += op.text
    else out.push({ ...op })
  }
  return out
}

/**
 * The steps that turn token list `x` into `y`, keeping as many tokens as possible (the longest
 * common subsequence). Tokens are compared as strings.
 */
export function diffKeys(x: readonly string[], y: readonly string[]): DiffStep[] {
  // the start and the end are usually unchanged: only compare what is in between
  let start = 0
  while (start < x.length && start < y.length && x[start] === y[start]) start++
  let endX = x.length
  let endY = y.length
  while (endX > start && endY > start && x[endX - 1] === y[endY - 1]) {
    endX--
    endY--
  }
  const n = endX - start
  const m = endY - start
  const steps: DiffStep[] = new Array<DiffStep>(start).fill('same')

  if (n > MAX_TOKENS || m > MAX_TOKENS) {
    for (let k = 0; k < n; k++) steps.push('del')
    for (let k = 0; k < m; k++) steps.push('add')
  } else {
    const w = m + 1
    // compare small numbers instead of strings: several times faster in the inner loop
    const ids = new Map<string, number>()
    const idOf = (t: string): number => {
      let id = ids.get(t)
      if (id === undefined) ids.set(t, (id = ids.size))
      return id
    }
    const xi = Int32Array.from(x.slice(start, endX), idOf)
    const yi = Int32Array.from(y.slice(start, endY), idOf)
    const lcs = new Uint16Array((n + 1) * w)
    for (let i = n - 1; i >= 0; i--) {
      const xv = xi[i] as number
      const row = i * w
      const next = row + w
      for (let j = m - 1; j >= 0; j--) {
        if (xv === yi[j]) {
          lcs[row + j] = (lcs[next + j + 1] as number) + 1
        } else {
          const down = lcs[next + j] as number
          const right = lcs[row + j + 1] as number
          lcs[row + j] = down > right ? down : right
        }
      }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (xi[i] === yi[j]) {
        steps.push('same')
        i++
        j++
      } else if ((lcs[(i + 1) * w + j] as number) >= (lcs[i * w + j + 1] as number)) {
        steps.push('del')
        i++
      } else {
        steps.push('add')
        j++
      }
    }
    for (; i < n; i++) steps.push('del')
    for (; j < m; j++) steps.push('add')
  }

  for (let k = endX; k < x.length; k++) steps.push('same')
  return steps
}

export function wordDiff(a: string, b: string): DiffOp[] {
  if (a === b) return a ? [{ type: 'same', text: a }] : []
  const x = tokens(a)
  const y = tokens(b)
  const ops: DiffOp[] = []
  let i = 0
  let j = 0
  for (const step of diffKeys(x, y)) {
    if (step === 'same') {
      ops.push({ type: 'same', text: x[i++] as string })
      j++
    } else if (step === 'del') ops.push({ type: 'del', text: x[i++] as string })
    else ops.push({ type: 'add', text: y[j++] as string })
  }
  return merge(ops)
}

/** Share of the words that changed, 0-100. */
export function changedPercent(ops: DiffOp[]): number {
  const count = (t: DiffOp['type']): number =>
    ops.filter((o) => o.type === t).reduce((n, o) => n + (o.text.match(/\S+/g)?.length ?? 0), 0)
  const same = count('same')
  const changed = count('del') + count('add')
  return same + changed === 0 ? 0 : Math.round((changed / (same + changed)) * 100)
}
