/**
 * The article as a reader sees it (the first option of every spin), together with a map
 * from each character back to its position in the spun source. The checks run on the plain
 * text; the map lets "jump to the problem" land on the right place in the editor.
 *
 * Follows the same rules as `parse`: escapes (\{ \} \| \\) show the escaped character,
 * a `|` or `}` outside any group is ordinary text, and an unclosed group runs to the end.
 */
export interface PlainText {
  text: string
  /** map[i] = index in the source of plain character i; map[text.length] = source length */
  map: number[]
}

export function plainWithMap(src: string): PlainText {
  const out: string[] = []
  const map: number[] = []
  // for each open group: are we currently in its first option?
  const stack: boolean[] = []
  let visible = true // every open group is in its first option
  const recompute = (): void => {
    visible = stack.every(Boolean)
  }
  for (let i = 0; i < src.length; i++) {
    const c = src[i] as string
    if (c === '\\' && i + 1 < src.length && '{}|\\'.includes(src[i + 1] as string)) {
      i++
      if (visible) {
        out.push(src[i] as string)
        map.push(i)
      }
    } else if (c === '{') {
      stack.push(true)
      recompute()
    } else if (c === '}' && stack.length > 0) {
      stack.pop()
      recompute()
    } else if (c === '|' && stack.length > 0) {
      stack[stack.length - 1] = false
      recompute()
    } else if (visible) {
      out.push(c)
      map.push(i)
    }
  }
  map.push(src.length)
  return { text: out.join(''), map }
}

/** Convert a [from, to) range in the plain text to a range in the spun source. */
export function toSourceRange(
  p: PlainText,
  from: number,
  to: number
): { from: number; to: number } {
  const a = p.map[Math.min(from, p.map.length - 1)] ?? 0
  const lastChar = p.map[Math.min(Math.max(to - 1, from), p.map.length - 2)]
  const b = lastChar === undefined ? a : lastChar + 1
  return { from: a, to: Math.max(a, b) }
}
