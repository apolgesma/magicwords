/**
 * Reads the structure of an article written in plain text with Markdown conventions:
 *
 *   # Title            ## Heading         - list item        1. numbered item
 *   | a | b |          [link text](url)   ![alt text](url)
 *
 * A backslash before a punctuation mark (\*, \#, \|, ...) makes it a plain character.
 * Offsets (`from`, `to`) refer to the text that was passed in.
 */

export interface Heading {
  level: number
  text: string
  from: number
  to: number
}

export type BlockType = 'heading' | 'paragraph' | 'list' | 'table' | 'code'

export interface Block {
  type: BlockType
  /** inline Markdown removed (emphasis, link syntax, images) */
  text: string
  from: number
  to: number
  level?: number
  items?: string[]
}

export interface Link {
  text: string
  url: string
  from: number
}

export interface ImageRef {
  alt: string
  url: string
  from: number
}

export interface Structure {
  blocks: Block[]
  headings: Heading[]
  paragraphs: Block[]
  lists: Block[]
  tables: Block[]
  links: Link[]
  images: ImageRef[]
  /** text of the first level-1 heading */
  title: string | null
}

const HEADING = /^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+(.*)$/
const TABLE_SEPARATOR = /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/
const FENCE = /^[ \t]*(```|~~~)/

const IMAGE = /(?<!(?<!\\)\\(?:\\\\)*)!\[((?:\\.|[^\]\\\n])*)\]\(([^)\n]*)\)/g
const LINK =
  /(?<!(?<!\\)\\(?:\\\\)*)(?<!(?<!\\)!)\[((?:\\.|[^\]\\\n])+)\]\(([^)\s\n]+)(?:\s+"[^"\n]*")?\)/g
const BARE_URL = /(?<![(\w])(?<!(?<!\\)\\(?:\\\\)*)https?:\/\/[^\s)<>]+/g
const ESCAPE = /\\([!-/:-@[-`{-~])/g

/** Remove inline Markdown so only the words a reader sees remain. */
export function stripInline(s: string): string {
  return s
    .replace(IMAGE, '')
    .replace(LINK, '$1')
    .replace(/(?<!(?<!\\)\\(?:\\\\)*)`([^`\n]+)`/g, '$1')
    .replace(/(?<!(?<!\\)\\(?:\\\\)*)(\*\*|__)((?:\\.|[^\\])+?)(?<!\\)\1/g, '$2')
    .replace(
      /(?<![\w*])(?<!(?<!\\)\\(?:\\\\)*)([*_])(?!\s)((?:\\.|[^\\])+?)(?<![\s\\])\1(?![\w*])/g,
      '$2'
    )
    .replace(/(?<!(?<!\\)\\(?:\\\\)*)~~((?:\\.|[^\\])+?)(?<!\\)~~/g, '$1')
    .replace(ESCAPE, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

interface Line {
  text: string
  from: number
  to: number
}

function lines(text: string): Line[] {
  const out: Line[] = []
  let from = 0
  for (const part of text.split('\n')) {
    const to = from + part.length
    out.push({ text: part.replace(/\r$/, ''), from, to })
    from = to + 1
  }
  return out
}

export function parseStructure(text: string): Structure {
  const ls = lines(text)
  const blocks: Block[] = []
  let i = 0
  while (i < ls.length) {
    const line = ls[i] as Line
    const t = line.text
    if (t.trim() === '') {
      i++
    } else if (FENCE.test(t)) {
      i++
      while (i < ls.length && !FENCE.test((ls[i] as Line).text)) i++
      const end = Math.min(i, ls.length - 1)
      blocks.push({ type: 'code', text: '', from: line.from, to: (ls[end] as Line).to })
      i = end + 1
    } else if (HEADING.test(t)) {
      const m = HEADING.exec(t) as RegExpExecArray
      blocks.push({
        type: 'heading',
        level: (m[1] as string).length,
        text: stripInline(m[2] as string),
        from: line.from,
        to: line.to
      })
      i++
    } else if (
      t.includes('|') &&
      i + 1 < ls.length &&
      TABLE_SEPARATOR.test((ls[i + 1] as Line).text) &&
      (ls[i + 1] as Line).text.includes('-')
    ) {
      const start = i
      while (i < ls.length && (ls[i] as Line).text.includes('|')) i++
      const rows = ls.slice(start, i)
      blocks.push({
        type: 'table',
        text: stripInline(
          rows
            .filter((r) => !TABLE_SEPARATOR.test(r.text))
            .map((r) => r.text.replace(/(?<!(?<!\\)\\(?:\\\\)*)\|/g, ' '))
            .join(' ')
        ),
        from: line.from,
        to: (rows[rows.length - 1] as Line).to
      })
    } else if (LIST_ITEM.test(t)) {
      const items: string[] = []
      while (i < ls.length) {
        const cur = (ls[i] as Line).text
        const m = LIST_ITEM.exec(cur)
        if (m) {
          items.push(stripInline(m[1] as string))
          i++
        } else if (cur.trim() !== '' && /^[ \t]+\S/.test(cur) && items.length > 0) {
          items[items.length - 1] += ' ' + stripInline(cur) // indented continuation
          i++
        } else break
      }
      blocks.push({
        type: 'list',
        text: items.join(' '),
        items,
        from: line.from,
        to: (ls[i - 1] as Line).to
      })
    } else {
      const start = i
      const parts: string[] = []
      while (i < ls.length) {
        const cur = (ls[i] as Line).text
        if (cur.trim() === '' || HEADING.test(cur) || FENCE.test(cur) || LIST_ITEM.test(cur)) break
        parts.push(cur.trim())
        i++
      }
      blocks.push({
        type: 'paragraph',
        text: stripInline(parts.join(' ')),
        from: (ls[start] as Line).from,
        to: (ls[i - 1] as Line).to
      })
    }
  }

  const headings: Heading[] = blocks
    .filter((b) => b.type === 'heading')
    .map((b) => ({ level: b.level as number, text: b.text, from: b.from, to: b.to }))

  const links: Link[] = []
  for (const m of text.matchAll(LINK)) {
    links.push({
      text: (m[1] as string).replace(ESCAPE, '$1'),
      url: m[2] as string,
      from: m.index as number
    })
  }
  for (const m of text.matchAll(BARE_URL)) {
    const at = m.index as number
    // a URL that is the target of a [text](url) link was already counted
    if (!links.some((l) => at > l.from && at < l.from + l.text.length + l.url.length + 6)) {
      links.push({ text: m[0], url: m[0], from: at })
    }
  }
  const images: ImageRef[] = Array.from(text.matchAll(IMAGE), (m) => ({
    alt: (m[1] as string).replace(ESCAPE, '$1').trim(),
    url: m[2] as string,
    from: m.index as number
  }))

  return {
    blocks,
    headings,
    paragraphs: blocks.filter((b) => b.type === 'paragraph'),
    lists: blocks.filter((b) => b.type === 'list'),
    tables: blocks.filter((b) => b.type === 'table'),
    links,
    images,
    title: headings.find((h) => h.level === 1)?.text ?? null
  }
}

/** All the words a reader reads: headings, paragraphs, lists and tables. Code is left out. */
export function readableText(s: Structure): string {
  return s.blocks
    .filter((b) => b.type !== 'code')
    .map((b) => b.text)
    .join('\n')
}
