import type { Node, Slice } from '@tiptap/pm/model'

export interface DocChange {
  /** replace [from, to) of the old document ... */
  from: number
  to: number
  /** ... with this piece of the new one */
  slice: Slice
}

/**
 * The smallest single replacement that turns document `a` into `b`, or null when they are the
 * same. Used so that an AI edit or a synonym changes only what differs: one small undo step,
 * and the cursor, the scroll position and the highlights elsewhere stay where they were.
 */
export function docChange(a: Node, b: Node): DocChange | null {
  const start = a.content.findDiffStart(b.content)
  if (start === null) return null
  const end = a.content.findDiffEnd(b.content) ?? { a: a.content.size, b: b.content.size }
  let endA = end.a
  let endB = end.b
  // repeated text can make the two ends cross: move both back past the start
  const overlap = start - Math.min(endA, endB)
  if (overlap > 0) {
    endA += overlap
    endB += overlap
  }
  return { from: start, to: endA, slice: b.slice(start, endB) }
}
