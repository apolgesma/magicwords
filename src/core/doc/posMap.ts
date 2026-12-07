/**
 * Maps positions between an article's Markdown and the editor's document.
 *
 * Every character a reader sees has one place in each. A segment ties a stretch of Markdown to a
 * stretch of the document: plain text maps character for character; an escaped character
 * (`\*`, two characters of Markdown, one in the document), a picture (`![alt](src)`, one
 * position in the document) and a line break are mapped as a whole. Markdown marks between
 * segments (`**`, `](url)`, `## `) have no place in the document: a position there moves to the
 * nearest text, forwards or backwards as asked.
 */

export interface Segment {
  /** [md, mdEnd) in the Markdown */
  md: number
  mdEnd: number
  /** [pm, pmEnd) in the document (ProseMirror positions) */
  pm: number
  pmEnd: number
}

/** -1: a position between two places goes to the earlier one; 1: to the later one */
export type Assoc = -1 | 1

type Key = 'md' | 'pm'
const END: Record<Key, 'mdEnd' | 'pmEnd'> = { md: 'mdEnd', pm: 'pmEnd' }

function mapThrough(segs: readonly Segment[], from: Key, x: number, assoc: Assoc): number {
  const to: Key = from === 'md' ? 'pm' : 'md'
  if (segs.length === 0) return from === 'md' ? 1 : 0
  // the last segment that starts at or before x
  let lo = 0
  let hi = segs.length - 1
  let at = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if ((segs[mid] as Segment)[from] <= x) {
      at = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  const seg = at >= 0 ? (segs[at] as Segment) : null
  const next = segs[at + 1]
  if (seg && x <= seg[END[from]]) {
    // at the very end of a segment, a later segment that starts right here wins when asked
    if (x === seg[END[from]] && assoc > 0 && next && next[from] === x) return next[to]
    // at the very start of a segment, an earlier one that ends right here wins when asked
    const prev = segs[at - 1]
    if (x === seg[from] && assoc < 0 && prev && prev[END[from]] === x) return prev[END[to]]
    const len = seg[END[from]] - seg[from]
    if (len === seg[END[to]] - seg[to]) return seg[to] + (x - seg[from])
    if (x === seg[from]) return seg[to]
    if (x === seg[END[from]]) return seg[END[to]]
    return assoc < 0 ? seg[to] : seg[END[to]]
  }
  // between segments: in Markdown marks, or before the first / after the last segment
  if (!seg) return (segs[0] as Segment)[to]
  if (!next) return seg[END[to]]
  return assoc < 0 ? seg[END[to]] : next[to]
}

export class PosMap {
  constructor(readonly segments: readonly Segment[]) {}

  /** The document position for a Markdown offset. */
  toDoc(md: number, assoc: Assoc = 1): number {
    return mapThrough(this.segments, 'md', md, assoc)
  }

  /** The Markdown offset for a document position. */
  toMarkdown(pm: number, assoc: Assoc = 1): number {
    return mapThrough(this.segments, 'pm', pm, assoc)
  }
}
