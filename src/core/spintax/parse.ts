/**
 * Spintax parser: {option one|option two|{nested a|nested b}}
 *
 * - `\{ \} \| \\` are escapes for literal characters.
 * - A `|` outside any {...} group is plain text.
 * - Parsing never throws: problems are reported in `errors` and the parser recovers.
 */

export interface TextNode {
  type: 'text'
  value: string
  start: number
  end: number
}
export interface SpinNode {
  type: 'spin'
  options: Node[][]
  start: number
  end: number
}
export type Node = TextNode | SpinNode

export interface ParseError {
  code: 'unclosed-spin' | 'unexpected-close' | 'empty-spin' | 'too-deep'
  message: string
  /** character offset in the source */
  pos: number
  severity: 'error' | 'warning'
}

export interface ParseResult {
  nodes: Node[]
  errors: ParseError[]
}

export const MAX_DEPTH = 100
const ESCAPABLE = new Set(['{', '}', '|', '\\'])

class Parser {
  private i = 0
  readonly errors: ParseError[] = []
  constructor(private readonly src: string) {}

  run(): Node[] {
    return this.seq(0, false)
  }

  private seq(depth: number, inSpin: boolean): Node[] {
    const nodes: Node[] = []
    let buf = ''
    let bufStart = this.i
    const append = (s: string): void => {
      if (buf === '') bufStart = this.i
      buf += s
    }
    const flush = (): void => {
      if (buf !== '') {
        nodes.push({ type: 'text', value: buf, start: bufStart, end: this.i })
        buf = ''
      }
    }
    const src = this.src
    while (this.i < src.length) {
      const c = src[this.i] as string
      if (c === '\\' && this.i + 1 < src.length && ESCAPABLE.has(src[this.i + 1] as string)) {
        const lit = src[this.i + 1] as string
        if (buf === '') bufStart = this.i
        buf += lit
        this.i += 2
      } else if (c === '{') {
        if (depth >= MAX_DEPTH) {
          this.errors.push({
            code: 'too-deep',
            message: `Spin groups are nested more than ${MAX_DEPTH} levels deep`,
            pos: this.i,
            severity: 'error'
          })
          append(c)
          this.i++
        } else {
          flush()
          nodes.push(this.spin(depth))
        }
      } else if (c === '}') {
        if (inSpin) break
        this.errors.push({
          code: 'unexpected-close',
          message: "Closing '}' has no matching '{'",
          pos: this.i,
          severity: 'error'
        })
        append(c)
        this.i++
      } else if (c === '|') {
        if (inSpin) break
        append(c)
        this.i++
      } else {
        append(c)
        this.i++
      }
    }
    flush()
    return nodes
  }

  private spin(depth: number): SpinNode {
    const start = this.i
    this.i++ // consume '{'
    const options: Node[][] = []
    for (;;) {
      options.push(this.seq(depth + 1, true))
      if (this.i >= this.src.length) {
        this.errors.push({
          code: 'unclosed-spin',
          message: "Opening '{' is never closed",
          pos: start,
          severity: 'error'
        })
        break
      }
      const c = this.src[this.i]
      this.i++
      if (c === '}') break
      // c === '|' -> next option
    }
    if (options.length === 1 && (options[0] as Node[]).length === 0) {
      this.errors.push({
        code: 'empty-spin',
        message: 'Empty spin group {}',
        pos: start,
        severity: 'warning'
      })
    }
    return { type: 'spin', options, start, end: this.i }
  }
}

export function parse(src: string): ParseResult {
  const p = new Parser(src)
  const nodes = p.run()
  return { nodes, errors: p.errors }
}

/** Escape text so that it round-trips through `parse`. */
export function escapeText(s: string, insideSpin: boolean): string {
  return insideSpin ? s.replace(/[\\{}|]/g, '\\$&') : s.replace(/[\\{}]/g, '\\$&')
}

export type SerializeStyle = 'braces' | 'tags'

/** Turn nodes back into source text. `tags` style uses [spin]a|b[/spin]. */
export function serialize(
  nodes: Node[],
  style: SerializeStyle = 'braces',
  insideSpin = false
): string {
  let out = ''
  for (const n of nodes) {
    if (n.type === 'text') {
      out += style === 'braces' ? escapeText(n.value, insideSpin) : n.value
    } else {
      const inner = n.options.map((o) => serialize(o, style, true)).join('|')
      out += style === 'braces' ? `{${inner}}` : `[spin]${inner}[/spin]`
    }
  }
  return out
}
