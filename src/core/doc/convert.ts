/**
 * Converts between an article's Markdown and the editor's document (TipTap / ProseMirror JSON,
 * in the shape of src/core/doc/extensions.ts).
 *
 * Markdown stays the article's saved form, and everything else in MagicWords (the checks, AI,
 * export, library) keeps working on it. The editor shows the document. `docToMarkdown` also
 * returns a PosMap, so a range found in the Markdown (a keyword, a misspelling, a check's
 * "show") can be found in the document and the other way round.
 *
 * Reading uses the same parser as export (src/core/export/document.ts), so the editor shows
 * what an export would contain. Writing checks every line by reading it back: if the result
 * differs (an unusual mix of marks, or text that looks like Markdown), the line is written again
 * with more escaping, and in the last resort with fewer marks. Converting a document to Markdown
 * and back gives the same document; converting Markdown to a document and back gives tidied
 * Markdown (`-` for bullets, `**bold**`, trimmed lines) that reads the same.
 */
import { parseDocument, parseInline, type Inline } from '../export/document'
import { PosMap, type Segment } from './posMap'

export interface MarkJSON {
  type: string
  attrs?: Record<string, unknown>
}

export interface NodeJSON {
  type: string
  attrs?: Record<string, unknown>
  content?: NodeJSON[]
  text?: string
  marks?: MarkJSON[]
}

// ------------------------------------------------------------------- Markdown → document

function inlineNodes(runs: Inline[]): NodeJSON[] {
  const out: NodeJSON[] = []
  for (const r of runs) {
    if (r.br) out.push({ type: 'hardBreak' })
    else if (r.image) out.push({ type: 'image', attrs: { src: r.image.src, alt: r.text } })
    else if (r.text) {
      const marks: MarkJSON[] = []
      // the editor's code mark goes with no other mark
      if (r.code) marks.push({ type: 'code' })
      else {
        if (r.href !== undefined) marks.push({ type: 'link', attrs: { href: r.href } })
        if (r.bold) marks.push({ type: 'bold' })
        if (r.italic) marks.push({ type: 'italic' })
        if (r.strike) marks.push({ type: 'strike' })
      }
      out.push(
        marks.length > 0 ? { type: 'text', text: r.text, marks } : { type: 'text', text: r.text }
      )
    }
  }
  return out
}

function textblock(type: string, runs: Inline[], attrs?: Record<string, unknown>): NodeJSON {
  const content = inlineNodes(runs)
  const node: NodeJSON = { type }
  if (attrs) node.attrs = attrs
  if (content.length > 0) node.content = content
  return node
}

/** The editor document for an article written in Markdown. */
export function markdownToDoc(markdown: string): NodeJSON {
  const content: NodeJSON[] = []
  for (const b of parseDocument(markdown, { raw: true })) {
    if (b.type === 'heading') {
      content.push(textblock('heading', b.inlines, { level: Math.min(6, Math.max(1, b.level)) }))
    } else if (b.type === 'paragraph') {
      content.push(textblock('paragraph', b.inlines))
    } else if (b.type === 'list') {
      content.push({
        type: b.ordered ? 'orderedList' : 'bulletList',
        ...(b.ordered ? { attrs: { start: b.start } } : {}),
        content: b.items.map((item) => ({
          type: 'listItem',
          content: [textblock('paragraph', item)]
        }))
      })
    } else if (b.type === 'table') {
      const width = Math.max(1, b.header.length, ...b.rows.map((r) => r.length))
      const row = (cells: Inline[][], type: string): NodeJSON => ({
        type: 'tableRow',
        content: Array.from({ length: width }, (_, i) => ({
          type,
          content: [textblock('paragraph', cells[i] ?? [])]
        }))
      })
      content.push({
        type: 'table',
        content: [row(b.header, 'tableHeader'), ...b.rows.map((r) => row(r, 'tableCell'))]
      })
    } else {
      content.push({
        type: 'codeBlock',
        ...(b.text ? { content: [{ type: 'text', text: b.text }] } : {})
      })
    }
  }
  if (content.length === 0) content.push({ type: 'paragraph' })
  return { type: 'doc', content }
}

// ------------------------------------------------------------------- document → Markdown

/** The size of a node in ProseMirror positions. */
export function nodeSize(n: NodeJSON): number {
  if (n.type === 'text') return (n.text ?? '').length
  if (n.type === 'hardBreak' || n.type === 'image') return 1
  return 2 + (n.content ?? []).reduce((sum, c) => sum + nodeSize(c), 0)
}

type MarkName = 'link' | 'bold' | 'italic' | 'strike' | 'code'
/** outermost first; code is always innermost because nothing is parsed inside it */
const MARK_ORDER: MarkName[] = ['link', 'bold', 'italic', 'strike', 'code']
const FLANKED: Array<'bold' | 'italic' | 'strike'> = ['bold', 'italic', 'strike']

interface Marks {
  link?: string
  bold?: boolean
  italic?: boolean
  strike?: boolean
  code?: boolean
}

type Item =
  | { kind: 'text'; text: string; marks: Marks; pm: number }
  | { kind: 'image'; alt: string; src: string; pm: number }

/** One line of Markdown and where its text is in the document. Offsets start at the line. */
interface Line {
  text: string
  segs: Segment[]
}

type Context = 'paragraph' | 'heading' | 'list' | 'cell'

function marksOf(json: MarkJSON[] | undefined): Marks {
  const m: Marks = {}
  for (const mark of json ?? []) {
    if (mark.type === 'link') {
      const href = String(mark.attrs?.href ?? '').trim()
      if (href) m.link = href
    } else if (mark.type === 'bold' || mark.type === 'italic' || mark.type === 'strike') {
      m[mark.type] = true
    } else if (mark.type === 'code') m.code = true
  }
  return m
}

const has = (m: Marks, name: MarkName): boolean => (name === 'link' ? !!m.link : !!m[name])

/** The marks two neighbours share (whitespace between them keeps only those). */
function shared(m: Marks, other: Item | undefined): Marks {
  const o = other?.kind === 'text' ? other.marks : {}
  const out: Marks = {}
  if (m.link && m.link === o.link) out.link = m.link
  for (const f of FLANKED) if (m[f] && o[f]) out[f] = true
  return out
}

/**
 * The inline content of a text block as lines of items. Line breaks start a new line, or become
 * a space where Markdown cannot break a line (headings, list items, table cells).
 */
function itemLines(content: NodeJSON[] | undefined, start: number, breaks: boolean): Item[][] {
  const lines: Item[][] = [[]]
  let p = start
  for (const n of content ?? []) {
    const cur = lines[lines.length - 1] as Item[]
    if (n.type === 'hardBreak') {
      if (breaks) lines.push([])
      else cur.push({ kind: 'text', text: ' ', marks: {}, pm: p })
    } else if (n.type === 'image') {
      cur.push({
        kind: 'image',
        alt: String(n.attrs?.alt ?? ''),
        src: String(n.attrs?.src ?? ''),
        pm: p
      })
    } else if (n.type === 'text') {
      // a line break inside text cannot happen in the editor, but pasted text could carry one
      const text = (n.text ?? '').replace(/[\r\n]/g, ' ')
      const marks = marksOf(n.marks)
      // a code span cannot hold a backtick: such text is written as plain text
      if (marks.code && text.includes('`')) delete marks.code
      cur.push({ kind: 'text', text, marks, pm: p })
    }
    p += nodeSize(n)
  }
  return lines
}

/** Markdown trims every line: whitespace at the ends of a line has no place in it. */
function trimItems(items: Item[]): Item[] {
  const out = items.slice()
  while (out.length > 0) {
    const f = out[0] as Item
    if (f.kind !== 'text') break
    const t = f.text.replace(/^\s+/, '')
    if (t === f.text) break
    if (t === '') out.shift()
    else out[0] = { ...f, text: t, pm: f.pm + (f.text.length - t.length) }
  }
  while (out.length > 0) {
    const l = out[out.length - 1] as Item
    if (l.kind !== 'text') break
    const t = l.text.replace(/\s+$/, '')
    if (t === l.text) break
    if (t === '') out.pop()
    else out[out.length - 1] = { ...l, text: t }
  }
  return out
}

/**
 * `**bold **` is not bold in Markdown: emphasis cannot start or end with a space. Whitespace at
 * the edge of an emphasised piece moves out of it (keeping only marks its neighbour shares).
 */
function splitFlanks(items: Item[]): Item[] {
  const out: Item[] = []
  items.forEach((it, i) => {
    if (it.kind !== 'text' || it.marks.code || !FLANKED.some((f) => it.marks[f])) {
      out.push(it)
      return
    }
    const prev = items[i - 1]
    const next = items[i + 1]
    const lead = (/^\s*/.exec(it.text) as RegExpExecArray)[0].length
    if (lead === it.text.length) {
      out.push({ ...it, marks: shared(shared(it.marks, prev), next) })
      return
    }
    const trail = (/\s*$/.exec(it.text) as RegExpExecArray)[0].length
    if (lead > 0) out.push({ ...it, text: it.text.slice(0, lead), marks: shared(it.marks, prev) })
    out.push({ ...it, text: it.text.slice(lead, it.text.length - trail), pm: it.pm + lead })
    if (trail > 0) {
      out.push({
        ...it,
        text: it.text.slice(it.text.length - trail),
        pm: it.pm + it.text.length - trail,
        marks: shared(it.marks, next)
      })
    }
  })
  return out
}

/**
 * A link or picture address that Markdown can hold: no spaces in a link, no closing bracket, and
 * no | (which would end a table cell).
 */
const encodeHref = (href: string): string =>
  href
    .trim()
    .replace(/[\r\n]/g, '')
    .replace(/ /g, '%20')
    .replace(/\)/g, '%29')
    .replace(/\|/g, '%7C')
const encodeSrc = (src: string): string =>
  src
    .trim()
    .replace(/[\r\n]/g, '')
    .replace(/\)/g, '%29')
    .replace(/\|/g, '%7C')

/** How hard a line is made safe: each level is tried until the line reads back the same. */
interface Level {
  italic: '*' | '_'
  escape: 'min' | 'full'
  drop: ReadonlySet<MarkName>
  /** write a link whose text is its own web address as the bare address */
  bare: boolean
}
const NONE = new Set<MarkName>()
const NO_ITALIC = new Set<MarkName>(['italic'])
const LINKS_ONLY = new Set<MarkName>(['bold', 'italic', 'strike', 'code'])
const ALL = new Set<MarkName>(MARK_ORDER)
/**
 * Lighter escaping comes first at every step, so a line that lost a mark is written the same way
 * when the resulting document is written again.
 */
const LEVELS: Level[] = [
  { italic: '*', escape: 'min', drop: NONE, bare: true },
  { italic: '_', escape: 'min', drop: NONE, bare: true },
  { italic: '*', escape: 'full', drop: NONE, bare: true },
  { italic: '_', escape: 'full', drop: NONE, bare: true },
  { italic: '*', escape: 'min', drop: NO_ITALIC, bare: true },
  { italic: '*', escape: 'full', drop: NO_ITALIC, bare: true },
  { italic: '*', escape: 'min', drop: LINKS_ONLY, bare: true },
  { italic: '*', escape: 'full', drop: LINKS_ONLY, bare: true },
  { italic: '*', escape: 'min', drop: ALL, bare: false },
  { italic: '*', escape: 'full', drop: ALL, bare: false }
]

const PUNCT = /[!-/:-@[-`{-~]/
const FULL_ESCAPE = new Set(['\\', '`', '*', '_', '[', ']', '~'])

/** Plain text as Markdown, escaping what could be read as Markdown. */
function writeText(
  line: Line,
  text: string,
  pm: number,
  level: Level,
  ctx: Context,
  inLink: boolean
): void {
  const escape = new Set<number>()
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string
    if ((ctx === 'cell' && c === '|') || (inLink && (c === '[' || c === ']'))) escape.add(i)
    // (a backslash at the end of a piece depends on what follows: see backslashesBeforeMarks)
    else if (
      level.escape === 'full' ? FULL_ESCAPE.has(c) : c === '\\' && PUNCT.test(text[i + 1] ?? '')
    )
      escape.add(i)
  }
  // a web address in plain text would become a link
  if (level.escape === 'full')
    for (const m of text.matchAll(/https?(:)\/\//g))
      escape.add((m.index as number) + m[0].indexOf(':'))
  let runStart = 0
  const flush = (end: number): void => {
    if (end > runStart) {
      line.segs.push({
        md: line.text.length,
        mdEnd: line.text.length + (end - runStart),
        pm: pm + runStart,
        pmEnd: pm + end
      })
      line.text += text.slice(runStart, end)
    }
  }
  for (const i of [...escape].sort((a, b) => a - b)) {
    flush(i)
    line.segs.push({
      md: line.text.length,
      mdEnd: line.text.length + 2,
      pm: pm + i,
      pmEnd: pm + i + 1
    })
    line.text += '\\' + text[i]
    runStart = i + 1
  }
  flush(text.length)
}

function writeRaw(line: Line, text: string, pm: number): void {
  if (!text) return
  line.segs.push({
    md: line.text.length,
    mdEnd: line.text.length + text.length,
    pm,
    pmEnd: pm + text.length
  })
  line.text += text
}

/** Which items are written as a bare web address. */
function bareLinks(items: Item[], level: Level): Set<number> {
  const out = new Set<number>()
  if (!level.bare || level.drop.has('link')) return out
  items.forEach((it, i) => {
    if (it.kind !== 'text' || !it.marks.link) return
    const href = it.marks.link
    const alone =
      !(items[i - 1]?.kind === 'text' && (items[i - 1] as { marks: Marks }).marks.link === href) &&
      !(items[i + 1]?.kind === 'text' && (items[i + 1] as { marks: Marks }).marks.link === href)
    if (
      alone &&
      it.text === href &&
      !it.marks.bold &&
      !it.marks.italic &&
      !it.marks.strike &&
      !it.marks.code &&
      /^https?:\/\/[^\s)<>]+$/.test(href) &&
      !/[.,;:!?]$/.test(href)
    )
      out.add(i)
  })
  return out
}

function emit(items: Item[], level: Level, ctx: Context): Line {
  const line: Line = { text: '', segs: [] }
  const stack: MarkName[] = []
  let href = ''
  const bare = bareLinks(items, level)
  const delim = (m: MarkName): string =>
    m === 'bold' ? '**' : m === 'italic' ? level.italic : m === 'strike' ? '~~' : '`'
  const close = (m: MarkName): void => {
    line.text += m === 'link' ? `](${encodeHref(href)})` : delim(m)
  }
  items.forEach((it, i) => {
    const want =
      it.kind === 'text'
        ? MARK_ORDER.filter(
            (m) => has(it.marks, m) && !level.drop.has(m) && !(m === 'link' && bare.has(i))
          )
        : []
    const link = it.kind === 'text' ? (it.marks.link ?? '') : ''
    let k = 0
    while (
      k < stack.length &&
      want.includes(stack[k] as MarkName) &&
      !(stack[k] === 'link' && link !== href)
    )
      k++
    // nothing can be opened inside code
    const code = stack.indexOf('code')
    if (code >= 0 && code < k && want.some((m) => !stack.includes(m))) k = code
    while (stack.length > k) close(stack.pop() as MarkName)
    for (const m of want) {
      if (stack.includes(m)) continue
      if (m === 'link') {
        line.text += '['
        href = link
      } else line.text += delim(m)
      stack.push(m)
    }
    if (it.kind === 'image') {
      const alt = it.alt
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[\\[\]|]/g, '\\$&')
      const s = `![${alt}](${encodeSrc(it.src)})`
      line.segs.push({
        md: line.text.length,
        mdEnd: line.text.length + s.length,
        pm: it.pm,
        pmEnd: it.pm + 1
      })
      line.text += s
    } else if (stack.includes('code') || bare.has(i)) writeRaw(line, it.text, it.pm)
    else writeText(line, it.text, it.pm, level, ctx, stack.includes('link'))
  })
  while (stack.length > 0) close(stack.pop() as MarkName)
  return backslashesBeforeMarks(line)
}

/**
 * A backslash at the end of a piece of text is followed by whatever comes next: a mark, a link
 * or the next piece. If that is punctuation, the backslash is escaped, so it stays a backslash.
 */
function backslashesBeforeMarks(line: Line): Line {
  const at: number[] = []
  for (const s of line.segs) {
    const linear = s.mdEnd - s.md === s.pmEnd - s.pm
    const last = s.mdEnd - 1
    if (
      linear &&
      s.mdEnd > s.md &&
      line.text[last] === '\\' &&
      PUNCT.test(line.text[s.mdEnd] ?? '')
    )
      at.push(last)
  }
  let out = line
  for (const k of at.reverse()) out = escapeAt(out, k)
  return out
}

/** Put a backslash before the character at k, keeping the map right. */
function escapeAt(line: Line, k: number): Line {
  const segs: Segment[] = []
  for (const s of line.segs) {
    const linear = s.mdEnd - s.md === s.pmEnd - s.pm
    if (s.mdEnd <= k && !(s.md === k && s.mdEnd === k)) segs.push(s)
    else if (s.md > k || (s.md === k && (!linear || s.mdEnd === s.md))) {
      segs.push({ ...s, md: s.md + 1, mdEnd: s.mdEnd + 1 })
    } else if (linear) {
      const p = s.pm + (k - s.md)
      if (k > s.md) segs.push({ md: s.md, mdEnd: k, pm: s.pm, pmEnd: p })
      segs.push({ md: k, mdEnd: k + 2, pm: p, pmEnd: p + 1 })
      if (k + 1 < s.mdEnd) segs.push({ md: k + 2, mdEnd: s.mdEnd + 1, pm: p + 1, pmEnd: s.pmEnd })
    } else segs.push({ ...s, mdEnd: s.mdEnd + 1 })
  }
  return { text: line.text.slice(0, k) + '\\' + line.text.slice(k), segs }
}

const SEPARATOR = /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/

/** A paragraph line must not read as a heading, list item, code fence or table line. */
function paragraphSafe(line: Line): Line {
  const t = line.text
  if (/^#{1,6}[ \t]/.test(t) || /^[-*+][ \t]/.test(t) || /^(```|~~~)/.test(t) || SEPARATOR.test(t))
    return escapeAt(line, 0)
  const m = /^\d{1,3}[.)][ \t]/.exec(t)
  return m ? escapeAt(line, m[0].length - 2) : line
}

/** `# C #` would lose its last `#`, which Markdown reads as a closing mark. */
function headingSafe(line: Line): Line {
  const m = /[ \t](#+)$/.exec(line.text)
  return m ? escapeAt(line, line.text.length - (m[1] as string).length) : line
}

// --- checking a line by reading it back

interface Run {
  text: string
  style: string
}

function styleOf(r: Inline): string {
  if (r.image) return `img:${r.image.src}`
  return [
    r.bold ? 'b' : '',
    r.italic ? 'i' : '',
    r.strike ? 's' : '',
    r.code ? 'c' : '',
    r.href ? `a:${r.href}` : ''
  ].join('|')
}

function normalizeRuns(runs: Inline[]): Run[] {
  const out: Run[] = []
  for (const r of runs) {
    if (!r.image && !r.text) continue
    const style = styleOf(r)
    const prev = out[out.length - 1]
    if (prev && !r.image && !prev.style.startsWith('img:') && prev.style === style)
      prev.text += r.text
    else out.push({ text: r.text, style })
  }
  return out
}

function expectedRuns(items: Item[], level: Level): Inline[] {
  return items.map((it): Inline => {
    if (it.kind === 'image') {
      return { text: it.alt.replace(/\s+/g, ' ').trim(), image: { src: encodeSrc(it.src) } }
    }
    const keep = (m: MarkName): boolean => has(it.marks, m) && !level.drop.has(m)
    const r: Inline = { text: it.text }
    if (keep('bold')) r.bold = true
    if (keep('italic')) r.italic = true
    if (keep('strike')) r.strike = true
    if (keep('code')) r.code = true
    if (keep('link')) r.href = encodeHref(it.marks.link as string)
    return r
  })
}

function readsBack(text: string, items: Item[], level: Level): boolean {
  const got = normalizeRuns(parseInline(text.trim(), {}, { raw: true }))
  const want = normalizeRuns(expectedRuns(items, level))
  return JSON.stringify(got) === JSON.stringify(want)
}

function writeLine(raw: Item[], ctx: Context): Line {
  // in a table cell, a | inside code would end the cell: such code is written as plain text
  const fitted =
    ctx === 'cell'
      ? raw.map((it) =>
          it.kind === 'text' && it.marks.code && it.text.includes('|')
            ? { ...it, marks: { ...it.marks, code: false } }
            : it
        )
      : raw
  const items = splitFlanks(trimItems(fitted))
  let line: Line = { text: '', segs: [] }
  for (const level of LEVELS) {
    line = emit(items, level, ctx)
    if (ctx === 'paragraph') line = paragraphSafe(line)
    if (ctx === 'heading') line = headingSafe(line)
    if (readsBack(line.text, items, level)) return line
  }
  return line
}

function prefix(line: Line, p: string): Line {
  return {
    text: p + line.text,
    segs: line.segs.map((s) => ({ ...s, md: s.md + p.length, mdEnd: s.mdEnd + p.length }))
  }
}

/** Join lines with a separator, moving the map along. */
function joinLines(lines: Line[], sep: string): Line {
  const out: Line = { text: '', segs: [] }
  lines.forEach((l, i) => {
    if (i > 0) out.text += sep
    out.segs.push(...prefix(l, out.text).segs)
    out.text += l.text
  })
  return out
}

/** The Markdown lines of one block, or null when it holds nothing to write. */
function blockLines(node: NodeJSON, pos: number): Line | null {
  const content = node.content ?? []
  switch (node.type) {
    case 'paragraph': {
      const lines = itemLines(content, pos + 1, true)
        .map((items) => writeLine(items, 'paragraph'))
        .filter((l) => l.text.trim() !== '')
      return lines.length > 0 ? joinLines(lines, '\n') : null
    }
    case 'heading': {
      const line = writeLine(itemLines(content, pos + 1, false)[0] ?? [], 'heading')
      if (!line.text.trim()) return null
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1))
      return prefix(line, '#'.repeat(level) + ' ')
    }
    case 'bulletList':
    case 'orderedList': {
      const ordered = node.type === 'orderedList'
      let n = Math.max(0, Number(node.attrs?.start ?? 1) || 0)
      let p = pos + 1
      const lines: Line[] = []
      for (const li of content) {
        const para = li.content?.[0]
        const items = para ? (itemLines(para.content, p + 2, false)[0] ?? []) : []
        const marker = ordered ? `${n++}. ` : '- '
        lines.push(prefix(writeLine(items, 'list'), marker))
        p += nodeSize(li)
      }
      return lines.length > 0 ? joinLines(lines, '\n') : null
    }
    case 'table': {
      const rows: Line[][] = []
      let r = pos + 1
      for (const row of content) {
        const cells: Line[] = []
        let c = r + 1
        for (const cell of row.content ?? []) {
          const para = cell.content?.[0]
          const items = para ? (itemLines(para.content, c + 2, false)[0] ?? []) : []
          cells.push(writeLine(items, 'cell'))
          c += nodeSize(cell)
        }
        rows.push(cells)
        r += nodeSize(row)
      }
      if (rows.length === 0) return null
      const width = Math.max(1, ...rows.map((cells) => cells.length))
      const lines = rows.map((cells): Line => {
        const padded = Array.from({ length: width }, (_, i) => cells[i] ?? { text: '', segs: [] })
        const l = prefix(joinLines(padded, ' | '), '| ')
        return { text: l.text + ' |', segs: l.segs }
      })
      const separator: Line = { text: `| ${Array(width).fill('---').join(' | ')} |`, segs: [] }
      return joinLines([lines[0] as Line, separator, ...lines.slice(1)], '\n')
    }
    case 'codeBlock': {
      const text = content.map((t) => t.text ?? '').join('')
      const fence = /^[ \t]*```/m.test(text) ? '~~~' : '```'
      return {
        text: `${fence}\n${text}\n${fence}`,
        segs: text
          ? [
              {
                md: fence.length + 1,
                mdEnd: fence.length + 1 + text.length,
                pm: pos + 1,
                pmEnd: pos + 1 + text.length
              }
            ]
          : []
      }
    }
    default:
      return null
  }
}

export interface MarkdownResult {
  markdown: string
  map: PosMap
}

/** The Markdown for an editor document, with the map between the two. */
export function docToMarkdown(doc: NodeJSON): MarkdownResult {
  const blocks: Line[] = []
  let pos = 0
  for (const node of doc.content ?? []) {
    const lines = blockLines(node, pos)
    if (lines) blocks.push(lines)
    pos += nodeSize(node)
  }
  const all = joinLines(blocks, '\n\n')
  return { markdown: all.text, map: new PosMap(all.segs) }
}

/** The Markdown an article has after a trip through the editor. */
export function normalizeMarkdown(markdown: string): string {
  return docToMarkdown(markdownToDoc(markdown)).markdown
}
