/**
 * Before and after as the reader sees them: both versions read into headings, paragraphs, lists
 * and tables, compared word by word, with the changed words (and blocks) marked. A word that only
 * gained or lost its formatting (made bold, turned into a link) counts as changed; the Markdown
 * marks themselves (**, [](), #) never do.
 */
import { parseDocument, type DocBlock, type Inline } from '../export/document'
import { diffKeys } from './diff'

export interface MarkedInline extends Inline {
  changed?: boolean
}

type Marked<T> = T extends { inlines: Inline[] }
  ? Omit<T, 'inlines'> & { inlines: MarkedInline[] }
  : T extends { items: Inline[][] }
    ? Omit<T, 'items'> & { items: MarkedInline[][] }
    : T extends { header: Inline[][] }
      ? Omit<T, 'header' | 'rows'> & { header: MarkedInline[][]; rows: MarkedInline[][][] }
      : Omit<T, 'text'> & { inlines: MarkedInline[] }

/** A block with its changed words marked; `changed` when the block itself is new or gone. */
export type MarkedBlock = Marked<DocBlock> & { changed?: boolean }

export interface FormattedDiff {
  before: MarkedBlock[]
  after: MarkedBlock[]
  /** share of the words that changed, 0-100 */
  changedPercent: number
}

interface Token {
  key: string
  /** a word a reader counts (not a space or a mark of structure) */
  word: boolean
  /** where its changed flag goes */
  mark: { changed?: boolean }
}

const SPLIT = /\s+|\S+/g

const styleKey = (r: Inline): string =>
  `${r.bold ? 'b' : ''}${r.italic ? 'i' : ''}${r.strike ? 's' : ''}${r.code ? 'c' : ''}${
    r.href ? `a${r.href}` : ''
  }`

/** One side, read into marked blocks, and its tokens in reading order. */
function read(markdown: string): { blocks: MarkedBlock[]; tokens: Token[] } {
  const tokens: Token[] = []
  const structure = (key: string, mark: { changed?: boolean }): void => {
    tokens.push({ key: `\u0000${key}`, word: false, mark })
  }
  // each piece of a run is one token, so it can be marked on its own
  const runs = (inlines: Inline[]): MarkedInline[] => {
    const out: MarkedInline[] = []
    for (const r of inlines) {
      if (r.br) {
        const piece: MarkedInline = { ...r }
        out.push(piece)
        tokens.push({ key: '\u0000br', word: false, mark: piece })
      } else if (r.image) {
        const piece: MarkedInline = { ...r }
        out.push(piece)
        tokens.push({ key: `\u0000img${r.image.src}\u0001${r.text}`, word: true, mark: piece })
      } else {
        const style = styleKey(r)
        for (const t of r.text.match(SPLIT) ?? []) {
          const piece: MarkedInline = { ...r, text: t }
          out.push(piece)
          tokens.push({ key: `${style}\u0001${t}`, word: /\S/.test(t), mark: piece })
        }
      }
    }
    return out
  }

  const blocks = parseDocument(markdown, { raw: true }).map((b): MarkedBlock => {
    switch (b.type) {
      case 'heading': {
        const block: MarkedBlock = { type: 'heading', level: b.level, inlines: [] }
        structure(`h${b.level}`, block)
        block.inlines = runs(b.inlines)
        return block
      }
      case 'paragraph': {
        const block: MarkedBlock = { type: 'paragraph', inlines: [] }
        structure('p', block)
        block.inlines = runs(b.inlines)
        return block
      }
      case 'code': {
        const block: MarkedBlock = { type: 'code', inlines: [] }
        structure('code', block)
        block.inlines = runs([{ text: b.text, code: true }])
        return block
      }
      case 'list': {
        const block: MarkedBlock = {
          type: 'list',
          ordered: b.ordered,
          start: b.start,
          items: []
        }
        structure(b.ordered ? 'ol' : 'ul', block)
        block.items = b.items.map((item) => {
          structure('li', {})
          return runs(item)
        })
        return block
      }
      case 'table': {
        const block: MarkedBlock = { type: 'table', header: [], rows: [] }
        structure('table', block)
        const row = (cells: Inline[][]): MarkedInline[][] => {
          structure('tr', {})
          return cells.map((cell) => {
            structure('td', {})
            return runs(cell)
          })
        }
        block.header = row(b.header)
        block.rows = b.rows.map(row)
        return block
      }
    }
  })
  return { blocks, tokens }
}

const sameLook = (a: MarkedInline, b: MarkedInline): boolean =>
  !a.br &&
  !b.br &&
  !a.image &&
  !b.image &&
  !!a.changed === !!b.changed &&
  styleKey(a) === styleKey(b)

/** Join neighbouring pieces that look the same, so a changed phrase is one mark. */
function join(inlines: MarkedInline[]): MarkedInline[] {
  const out: MarkedInline[] = []
  for (const r of inlines) {
    const prev = out[out.length - 1]
    // a space between two changed words is part of the change
    if (prev && sameLook(prev, r)) prev.text += r.text
    else out.push({ ...r })
  }
  return out
}

function tidy(blocks: MarkedBlock[]): MarkedBlock[] {
  return blocks.map((b) => {
    if (b.type === 'list') return { ...b, items: b.items.map(join) }
    if (b.type === 'table')
      return { ...b, header: b.header.map(join), rows: b.rows.map((r) => r.map(join)) }
    return { ...b, inlines: join(b.inlines) }
  })
}

/**
 * A space between two changed pieces is shown as changed too, so "the quick fox" → "a slow
 * cat" is one mark rather than three.
 */
function bridgeSpaces(tokens: Token[]): void {
  for (let k = 1; k < tokens.length - 1; k++) {
    const t = tokens[k] as Token
    if (t.word || t.key.startsWith('\u0000') || t.mark.changed) continue
    if ((tokens[k - 1] as Token).mark.changed && (tokens[k + 1] as Token).mark.changed)
      t.mark.changed = true
  }
}

export function formattedDiff(before: string, after: string): FormattedDiff {
  const a = read(before)
  const b = read(after)
  let i = 0
  let j = 0
  let same = 0
  let changed = 0
  for (const step of diffKeys(
    a.tokens.map((t) => t.key),
    b.tokens.map((t) => t.key)
  )) {
    if (step === 'same') {
      if ((a.tokens[i] as Token).word) same++
      i++
      j++
    } else if (step === 'del') {
      const t = a.tokens[i++] as Token
      t.mark.changed = true
      if (t.word) changed++
    } else {
      const t = b.tokens[j++] as Token
      t.mark.changed = true
      if (t.word) changed++
    }
  }
  bridgeSpaces(a.tokens)
  bridgeSpaces(b.tokens)
  return {
    before: tidy(a.blocks),
    after: tidy(b.blocks),
    changedPercent: same + changed === 0 ? 0 : Math.round((changed / (same + changed)) * 100)
  }
}
