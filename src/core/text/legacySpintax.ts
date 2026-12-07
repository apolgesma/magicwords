/**
 * Older versions of MagicWords wrote spintax: {big|large|huge}, where the first option is the
 * original word. Spinning is gone, so such text is turned back into plain wording: the first
 * option of every group.
 *
 * Text counts as spintax only if it holds at least one {a|b} group on one line, so ordinary
 * braces (code, templates) are left alone.
 */

const GROUP = /\{[^{}\n]*\|[^{}\n]*\}/

export function hasSpintax(text: string): boolean {
  return GROUP.test(text)
}

/**
 * The first option of every group, with escapes (\{ \} \| \\) turned into the plain character.
 * A `|` or `}` outside any group is ordinary text, and an unclosed group runs to the end.
 */
export function flattenSpintax(src: string): string {
  const out: string[] = []
  // for each open group: are we still in its first option?
  const stack: boolean[] = []
  let visible = true
  for (let i = 0; i < src.length; i++) {
    const c = src[i] as string
    if (c === '\\' && i + 1 < src.length && '{}|\\'.includes(src[i + 1] as string)) {
      i++
      if (visible) out.push(src[i] as string)
    } else if (c === '{') {
      stack.push(true)
    } else if (c === '}' && stack.length > 0) {
      stack.pop()
      visible = stack.every(Boolean)
    } else if (c === '|' && stack.length > 0) {
      stack[stack.length - 1] = false
      visible = false
    } else if (visible) {
      out.push(c)
    }
  }
  return out.join('')
}
