/**
 * Word-level difference between two texts, for showing "before and after".
 * Concatenating the `same` and `del` parts gives back `a`; `same` and `add` give back `b`.
 */
export type DiffOp = { type: 'same' | 'del' | 'add'; text: string }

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

export function wordDiff(a: string, b: string): DiffOp[] {
  if (a === b) return a ? [{ type: 'same', text: a }] : []
  const x = tokens(a)
  const y = tokens(b)

  // the start and the end are usually unchanged: only compare what is in between
  let start = 0
  while (start < x.length && start < y.length && x[start] === y[start]) start++
  let endX = x.length
  let endY = y.length
  while (endX > start && endY > start && x[endX - 1] === y[endY - 1]) {
    endX--
    endY--
  }
  const head = x.slice(0, start).join('')
  const tail = x.slice(endX).join('')
  const ax = x.slice(start, endX)
  const by = y.slice(start, endY)

  const ops: DiffOp[] = []
  if (head) ops.push({ type: 'same', text: head })

  if (ax.length > MAX_TOKENS || by.length > MAX_TOKENS) {
    if (ax.length) ops.push({ type: 'del', text: ax.join('') })
    if (by.length) ops.push({ type: 'add', text: by.join('') })
  } else {
    // longest common subsequence of the middle parts
    const n = ax.length
    const m = by.length
    const w = m + 1
    // compare small numbers instead of strings: several times faster in the inner loop
    const ids = new Map<string, number>()
    const idOf = (t: string): number => {
      let id = ids.get(t)
      if (id === undefined) ids.set(t, (id = ids.size))
      return id
    }
    const xi = Int32Array.from(ax, idOf)
    const yi = Int32Array.from(by, idOf)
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
      if (ax[i] === by[j]) {
        ops.push({ type: 'same', text: ax[i] as string })
        i++
        j++
      } else if ((lcs[(i + 1) * w + j] as number) >= (lcs[i * w + j + 1] as number)) {
        ops.push({ type: 'del', text: ax[i++] as string })
      } else {
        ops.push({ type: 'add', text: by[j++] as string })
      }
    }
    while (i < n) ops.push({ type: 'del', text: ax[i++] as string })
    while (j < m) ops.push({ type: 'add', text: by[j++] as string })
  }

  if (tail) ops.push({ type: 'same', text: tail })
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
