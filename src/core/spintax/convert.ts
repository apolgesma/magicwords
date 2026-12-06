import { parse, serialize, type Node, type ParseError } from './parse'

export type PickMode = 'first' | 'last' | 'longest' | 'shortest'

function plain(nodes: Node[], mode: PickMode): string {
  let out = ''
  for (const n of nodes) {
    if (n.type === 'text') {
      out += n.value
      continue
    }
    const texts = n.options.map((o) => plain(o, mode))
    let pick = texts[0] as string
    if (mode === 'last') pick = texts[texts.length - 1] as string
    else if (mode === 'longest') pick = texts.reduce((a, b) => (b.length > a.length ? b : a))
    else if (mode === 'shortest') pick = texts.reduce((a, b) => (b.length < a.length ? b : a))
    out += pick
  }
  return out
}

/** Remove all spins, keeping one option from each (default: the first = the original wording). */
export function stripSpins(src: string, mode: PickMode = 'first'): string {
  return plain(parse(src).nodes, mode)
}

/** {a|b} -> [spin]a|b[/spin] */
export function toSpinTags(src: string): string {
  return serialize(parse(src).nodes, 'tags')
}

/**
 * [spin]a|b[/spin] -> {a|b}. Literal braces and backslashes in the text are
 * escaped first so they are not mistaken for spin groups.
 */
export function fromSpinTags(src: string): string {
  const re = /\[spin\]|\[\/spin\]/gi
  const esc = (s: string): string => s.replace(/[\\{}]/g, '\\$&')
  let out = ''
  let last = 0
  let depth = 0
  for (let m = re.exec(src); m; m = re.exec(src)) {
    out += esc(src.slice(last, m.index))
    if (m[0].toLowerCase() === '[spin]') {
      out += '{'
      depth++
    } else {
      out += '}'
      depth = Math.max(0, depth - 1)
    }
    last = m.index + m[0].length
  }
  out += esc(src.slice(last))
  return out
}

/** Check spintax and return problems (empty array = fine). */
export function validate(src: string): ParseError[] {
  return parse(src).errors
}
