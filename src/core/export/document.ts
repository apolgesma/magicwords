/**
 * Turns an article written with Markdown conventions into a small document model that the
 * exporters (Word, web page, plain text) render. It understands the same subset the checks read:
 *
 *   # Title   ## Heading   - item   1. item   | table |   ```code```
 *   **bold**  *italic*  ~~struck~~  `code`  [link](https://…)  ![alt](https://…)
 *
 * Single line breaks inside a paragraph are kept: many articles put one paragraph per line.
 * A backslash before a punctuation mark (\*, \_, \[, \#, \|, ...) makes it a plain character.
 */
import { parseStructure } from '../text/markdown'

export interface Inline {
  text: string
  bold?: boolean
  italic?: boolean
  strike?: boolean
  code?: boolean
  /** only http(s) and mailto links are kept; anything else becomes plain text */
  href?: string
  /** an image: `text` is its alt text; `src` passed `safeImageSrc` */
  image?: { src: string }
  /** a line break (text is empty) */
  br?: boolean
}

export type DocBlock =
  | { type: 'heading'; level: number; inlines: Inline[] }
  | { type: 'paragraph'; inlines: Inline[] }
  | { type: 'list'; ordered: boolean; start: number; items: Inline[][] }
  | { type: 'table'; header: Inline[][]; rows: Inline[][][] }
  | { type: 'code'; text: string }

type Style = Pick<Inline, 'bold' | 'italic' | 'strike' | 'href'>

const SAFE_URL = /^(https?:\/\/|mailto:)/i

/** A link target that is safe to put in a document someone will click. */
export function safeUrl(url: string): string | undefined {
  const u = url.trim()
  return SAFE_URL.test(u) && !/[\s<>"]/.test(u) ? u : undefined
}

/**
 * A picture's address: on the web, a file on this computer (pictures made in MagicWords), or a
 * path next to the exported file. Any other scheme (javascript:, data:) is dropped.
 */
export function safeImageSrc(src: string): string | undefined {
  const u = src.trim()
  if (!u || /[\s<>"]/.test(u)) return undefined
  if (/^(https?:\/\/|file:\/\/)/i.test(u)) return u
  // a relative path: no scheme, and not starting at the root of a drive
  return /^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//') ? undefined : u
}

export interface ParseOptions {
  /**
   * Keep every link and picture address as written (for the editor). Without it, unsafe
   * addresses are dropped, as an exported document needs.
   */
  raw?: boolean
}

/** A backslash before ASCII punctuation makes that character plain text. */
const ESCAPE = /\\([!-/:-@[-`{-~])/g

/** The text with Markdown escapes turned back into the characters they stand for. */
export function unescapeMarkdown(s: string): string {
  return s.replace(ESCAPE, '$1')
}

interface Rule {
  re: RegExp
  make(m: RegExpExecArray, style: Style, opts: ParseOptions): Inline[]
}

const RULES: Rule[] = [
  {
    re: ESCAPE,
    make: (m, style) => [{ ...clean(style), text: m[1] as string }]
  },
  {
    re: /(?<!(?<!\\)\\(?:\\\\)*)!\[((?:\\.|[^\]\\\n])*)\]\(([^)\n]*)\)/g,
    make: (m, _style, opts) => {
      const src = opts.raw ? (m[2] as string).trim() : safeImageSrc(m[2] as string)
      const alt = unescapeMarkdown(m[1] as string).trim()
      return src !== undefined ? [{ text: alt, image: { src } }] : []
    }
  },
  {
    re: /(?<!(?<!\\)\\(?:\\\\)*)(?<!(?<!\\)!)\[((?:\\.|[^\]\\\n])+)\]\(([^)\s\n]+)(?:\s+"[^"\n]*")?\)/g,
    make: (m, style, opts) =>
      parseInline(
        m[1] as string,
        { ...style, href: opts.raw ? (m[2] as string) : safeUrl(m[2] as string) },
        opts
      )
  },
  {
    re: /(?<!(?<!\\)\\(?:\\\\)*)`([^`\n]+)`/g,
    make: (m, style) => [{ ...clean(style), text: m[1] as string, code: true }]
  },
  {
    re: /(?<!(?<!\\)\\(?:\\\\)*)(\*\*|__)(?!\s)((?:\\.|[^\\])+?)(?<![\s\\])\1/g,
    make: (m, style, opts) => parseInline(m[2] as string, { ...style, bold: true }, opts)
  },
  {
    re: /(?<!(?<!\\)\\(?:\\\\)*)~~((?:\\.|[^\\])+?)(?<!\\)~~/g,
    make: (m, style, opts) => parseInline(m[1] as string, { ...style, strike: true }, opts)
  },
  {
    re: /(?<![\w*])(?<!(?<!\\)\\(?:\\\\)*)([*_])(?!\s)((?:\\.|[^\\])+?)(?<![\s\\])\1(?![\w*])/g,
    make: (m, style, opts) => parseInline(m[2] as string, { ...style, italic: true }, opts)
  },
  {
    re: /(?<![(\w])(?<!(?<!\\)\\(?:\\\\)*)https?:\/\/[^\s)<>]+/g,
    make: (m, style) => {
      // a sentence's full stop or comma is not part of the address
      const url = (m[0] as string).replace(/[.,;:!?]+$/, '')
      const rest = (m[0] as string).slice(url.length)
      const out: Inline[] = [{ ...clean(style), text: url, href: style.href ?? safeUrl(url) }]
      if (rest) out.push({ ...clean(style), text: rest })
      return out
    }
  }
]

/** Drop style flags that are not set, so results compare cleanly. */
function clean(style: Style): Style {
  const out: Style = {}
  if (style.bold) out.bold = true
  if (style.italic) out.italic = true
  if (style.strike) out.strike = true
  if (style.href) out.href = style.href
  return out
}

/** Parse one line of inline Markdown into styled runs. */
export function parseInline(s: string, style: Style = {}, opts: ParseOptions = {}): Inline[] {
  const out: Inline[] = []
  let pos = 0
  while (pos < s.length) {
    let best: { m: RegExpExecArray; rule: Rule } | null = null
    for (const rule of RULES) {
      rule.re.lastIndex = pos
      const m = rule.re.exec(s)
      if (m && (!best || m.index < best.m.index)) best = { m, rule }
    }
    if (!best) break
    if (best.m.index > pos) out.push({ ...clean(style), text: s.slice(pos, best.m.index) })
    out.push(...best.rule.make(best.m, style, opts))
    pos = best.m.index + best.m[0].length
  }
  if (pos < s.length) out.push({ ...clean(style), text: s.slice(pos) })
  return merge(out)
}

/** Join neighbouring runs with the same style. */
function merge(runs: Inline[]): Inline[] {
  const out: Inline[] = []
  for (const r of runs) {
    if (r.text === '' && !r.br && !r.image) continue
    const prev = out[out.length - 1]
    if (
      prev &&
      !prev.br &&
      !r.br &&
      !prev.image &&
      !r.image &&
      !!prev.bold === !!r.bold &&
      !!prev.italic === !!r.italic &&
      !!prev.strike === !!r.strike &&
      !!prev.code === !!r.code &&
      prev.href === r.href
    ) {
      prev.text += r.text
    } else out.push({ ...r })
  }
  return out
}

const LIST_ITEM = /^[ \t]*([-*+]|\d{1,3}[.)])[ \t]+(.*)$/
const HEADING = /^#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/
const SEPARATOR = /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/

function cells(line: string): string[] {
  let t = line.trim()
  if (t.startsWith('|')) t = t.slice(1)
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1)
  return t.split(/(?<!(?<!\\)\\(?:\\\\)*)\|/).map((c) => c.trim())
}

/** The article as a list of blocks, ready to render. */
export function parseDocument(text: string, opts: ParseOptions = {}): DocBlock[] {
  const src = text.replace(/\r\n?/g, '\n')
  const out: DocBlock[] = []
  for (const b of parseStructure(src).blocks) {
    const raw = src.slice(b.from, b.to)
    const lines = raw.split('\n')
    if (b.type === 'heading') {
      const m = HEADING.exec(raw)
      out.push({
        type: 'heading',
        level: b.level ?? 1,
        inlines: parseInline(m?.[1] ?? raw, {}, opts)
      })
    } else if (b.type === 'code') {
      const body = lines.slice(1)
      if (body.length > 0 && /^[ \t]*(```|~~~)/.test(body[body.length - 1] as string)) body.pop()
      out.push({ type: 'code', text: body.join('\n') })
    } else if (b.type === 'table') {
      const rows = lines
        .filter((l) => !SEPARATOR.test(l))
        .map((l) => cells(l).map((c) => parseInline(c, {}, opts)))
      out.push({ type: 'table', header: rows[0] ?? [], rows: rows.slice(1) })
    } else if (b.type === 'list') {
      const items: string[] = []
      const first = LIST_ITEM.exec(lines[0] as string)
      const marker = first?.[1] ?? '-'
      const ordered = /^\d/.test(marker)
      for (const l of lines) {
        const m = LIST_ITEM.exec(l)
        if (m) items.push(m[2] as string)
        else if (l.trim() && items.length > 0) items[items.length - 1] += ' ' + l.trim()
      }
      out.push({
        type: 'list',
        ordered,
        start: ordered ? parseInt(marker, 10) || 1 : 1,
        items: items.map((i) => parseInline(i, {}, opts))
      })
    } else {
      const inlines: Inline[] = []
      lines.forEach((l, i) => {
        if (i > 0) inlines.push({ text: '', br: true })
        inlines.push(...parseInline(l.trim(), {}, opts))
      })
      out.push({ type: 'paragraph', inlines })
    }
  }
  return out
}

/** The words of a run list, as a reader sees them. */
export function inlineText(runs: Inline[]): string {
  return runs.map((r) => (r.br ? '\n' : r.text)).join('')
}

/** The text of the first level-1 heading, if any. */
export function documentTitle(blocks: DocBlock[]): string | null {
  const h = blocks.find((b) => b.type === 'heading' && b.level === 1)
  return h && h.type === 'heading' ? inlineText(h.inlines).trim() || null : null
}
