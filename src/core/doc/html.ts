/**
 * HTML in and out of the article. HTML coming in (a pasted web page, Word or Google Docs, an
 * opened .html or .docx) is tidied into the shapes the article can hold (see extensions.ts),
 * read with the editor's schema, and written as the article's Markdown. HTML going out is the
 * export's HTML for the article's Markdown.
 *
 * Reading needs a DOM: the app's window, or happy-dom in the tests.
 */
import { getSchema } from '@tiptap/core'
import { DOMParser as PMDOMParser, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model'
import { parseDocument } from '../export/document'
import { renderBodyHtml } from '../export/render'
import { docToMarkdown, markdownToDoc, type NodeJSON } from './convert'
import { documentExtensions } from './extensions'

let schema: Schema | null = null
/** The article's schema, without an editor. */
export function documentSchema(): Schema {
  schema ??= getSchema(documentExtensions())
  return schema
}

export interface HtmlInOptions {
  /** the address of the file the HTML came from, for its relative links and pictures */
  base?: string
  /**
   * A whole web page: only its <article> or <main> is read when it has one, and menus, side
   * bars and footers are left out.
   */
  page?: boolean
}

const DROP = [
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'canvas',
  'video',
  'audio',
  'input',
  'select',
  'textarea',
  'button',
  'meta',
  'link',
  'title',
  'head'
].join(',')
/** on a web page, the parts around the article */
const PAGE_DROP = 'nav,aside,footer,form,dialog'
const BLOCK = new Set([
  'P',
  'DIV',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'PRE',
  'BLOCKQUOTE',
  'SECTION',
  'ARTICLE',
  'HEADER',
  'FIGURE',
  'FIGCAPTION',
  'DL',
  'DT',
  'DD',
  'ADDRESS'
])
const LIST = new Set(['UL', 'OL'])
/** the space that does not break (U+00A0) */
const NBSP = /\xa0/
const NBSP_ALL = /\xa0/g

const isElement = (n: Node): n is HTMLElement => n.nodeType === 1

/** The children of `el` as a list, safe to change while walking. */
const kids = (el: Node): Node[] => Array.from(el.childNodes)

function unwrap(el: Element): void {
  el.replaceWith(...kids(el))
}

/**
 * Word writes list items as paragraphs styled `mso-list`, each starting with its bullet or
 * number in a span marked `mso-list:Ignore`. They become real lists (one level).
 */
function wordLists(root: HTMLElement): void {
  const isItem = (n: Node | null): n is HTMLElement =>
    !!n &&
    isElement(n) &&
    n.tagName === 'P' &&
    /mso-list:\s*l\d/i.test(n.getAttribute('style') ?? '')
  for (const p of Array.from(root.querySelectorAll('p'))) {
    if (!p.isConnected || !isItem(p)) continue
    // the run of item paragraphs starting here (blank text between them does not end it)
    const run: HTMLElement[] = []
    for (let n: Node | null = p; n; n = n.nextSibling) {
      if (isItem(n)) run.push(n)
      else if (n.nodeType === 3 && !n.textContent?.trim()) continue
      else break
    }
    let list: HTMLElement | null = null
    for (const item of run) {
      const marker = item.querySelector(
        '[style*="mso-list:Ignore" i], [style*="mso-list: Ignore" i]'
      )
      const ordered = /^\s*(\w{1,4}|\d+)[.)]/.test(marker?.textContent ?? '')
      marker?.remove()
      const tag = ordered ? 'OL' : 'UL'
      if (!list || list.tagName !== tag) {
        list = item.ownerDocument.createElement(tag)
        item.before(list)
      }
      const li = item.ownerDocument.createElement('li')
      li.append(...kids(item))
      list.append(li)
      item.remove()
    }
  }
}

/**
 * A list item or table cell holds one paragraph: several blocks inside one are joined with line
 * breaks, and lists inside a cell become lines starting with "• ".
 */
function oneParagraph(el: HTMLElement): void {
  const blocks = kids(el).filter(
    (n) => isElement(n) && (BLOCK.has(n.tagName) || LIST.has(n.tagName))
  )
  if (!blocks.length) return
  // the HTML ProseMirror writes (<li><p>…</p></li>) is already in shape
  if (
    blocks.length === 1 &&
    (blocks[0] as HTMLElement).tagName === 'P' &&
    kids(el).every((n) => n === blocks[0] || (n.nodeType === 3 && !n.textContent?.trim()))
  )
    return
  const doc = el.ownerDocument
  const out: Node[] = []
  let line: Node[] = []
  const endLine = (): void => {
    if (line.some((n) => n.textContent?.trim() || (isElement(n) && n.querySelector('img')))) {
      if (out.length) out.push(doc.createElement('br'))
      out.push(...line)
    }
    line = []
  }
  const walk = (nodes: Node[]): void => {
    for (const n of nodes) {
      if (isElement(n) && LIST.has(n.tagName)) {
        endLine()
        for (const li of kids(n)) {
          if (!isElement(li)) continue
          line.push(doc.createTextNode('• '))
          walk(kids(li))
          endLine()
        }
      } else if (isElement(n) && BLOCK.has(n.tagName)) {
        endLine()
        walk(kids(n))
        endLine()
      } else line.push(n)
    }
  }
  walk(kids(el))
  endLine()
  el.replaceChildren(...out)
}

/** Lists inside lists move up beside their item: the article's lists have one level. */
function flattenLists(root: HTMLElement): void {
  const lists = Array.from(root.querySelectorAll('ul,ol')).filter(
    (l) => !l.parentElement?.closest('ul,ol')
  )
  for (const list of lists) {
    const items: HTMLElement[] = []
    const collect = (l: Element): void => {
      for (const n of kids(l)) {
        if (!isElement(n)) continue
        if (n.tagName !== 'LI') {
          if (LIST.has(n.tagName)) collect(n)
          continue
        }
        const inner = Array.from(n.children).filter((c) => LIST.has(c.tagName))
        inner.forEach((c) => c.remove())
        items.push(n)
        inner.forEach(collect)
      }
    }
    collect(list)
    list.replaceChildren(...items)
    items.forEach(oneParagraph)
  }
}

/**
 * Tables: cells spanning several columns or rows are split into one cell per place, so every
 * row has the same cells; a caption goes above the table; tables inside tables become text.
 */
function tidyTables(root: HTMLElement): void {
  for (const inner of Array.from(root.querySelectorAll('table table')).reverse()) {
    const p = inner.ownerDocument.createElement('span')
    p.textContent = Array.from((inner as HTMLTableElement).rows)
      .map((r) => Array.from(r.cells, (c) => c.textContent?.trim() ?? '').join(' · '))
      .join(' / ')
    inner.replaceWith(p)
  }
  for (const table of Array.from(root.querySelectorAll('table')) as HTMLTableElement[]) {
    const doc = table.ownerDocument
    const caption = table.querySelector('caption')
    if (caption) {
      const p = doc.createElement('p')
      p.append(...kids(caption))
      caption.remove()
      table.before(p)
    }
    const rows = Array.from(table.querySelectorAll('tr')).filter(
      (r) => r.closest('table') === table
    )
    const grid: Array<Array<HTMLTableCellElement | 'th' | 'td'>> = rows.map(() => [])
    rows.forEach((row, r) => {
      let col = 0
      for (const cell of Array.from(row.children) as HTMLTableCellElement[]) {
        if (cell.tagName !== 'TD' && cell.tagName !== 'TH') continue
        while (grid[r]?.[col] !== undefined) col++
        const cs = Math.min(Math.max(1, Number(cell.getAttribute('colspan')) || 1), 50)
        const rs = Math.min(Math.max(1, Number(cell.getAttribute('rowspan')) || 1), rows.length - r)
        const tag = cell.tagName === 'TH' ? 'th' : 'td'
        for (let dr = 0; dr < rs; dr++)
          for (let dc = 0; dc < cs; dc++)
            (grid[r + dr] as Array<HTMLTableCellElement | 'th' | 'td'>)[col + dc] =
              dr === 0 && dc === 0 ? cell : tag
        cell.removeAttribute('colspan')
        cell.removeAttribute('rowspan')
        col += cs
      }
    })
    rows.forEach((row, r) => {
      const cells = Array.from(grid[r] ?? [], (c) => c ?? 'td').map((c) =>
        typeof c === 'string' ? doc.createElement(c) : c
      )
      row.replaceChildren(...cells)
      cells.forEach(oneParagraph)
    })
  }
}

/** Turn HTML from anywhere into tidy HTML the article's schema reads well. */
export function cleanHtml(html: string, opts: HtmlInOptions = {}): HTMLElement {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  let root: HTMLElement = doc.body
  if (opts.page) {
    const articles = doc.querySelectorAll('article')
    const main = doc.querySelector('main')
    if (articles.length === 1) root = articles[0] as HTMLElement
    else if (main) root = main
    root.querySelectorAll(PAGE_DROP).forEach((e) => e.remove())
  }
  root.querySelectorAll(DROP).forEach((e) => e.remove())
  root.querySelectorAll('[hidden],[aria-hidden="true"]').forEach((e) => e.remove())
  root.querySelectorAll('[style]').forEach((e) => {
    if (/display\s*:\s*none/i.test(e.getAttribute('style') ?? '')) e.remove()
  })
  // Google Docs and Safari leave these
  root.querySelectorAll('br.Apple-interchange-newline').forEach((e) => e.remove())

  const walker = doc.createTreeWalker(root, 0x80 /* comments */)
  const comments: Node[] = []
  while (walker.nextNode()) comments.push(walker.currentNode)
  comments.forEach((c) => c.parentNode?.removeChild(c))

  // links and pictures with addresses relative to the file
  if (opts.base) {
    const abs = (v: string | null): string | null => {
      if (!v || /^(#|[a-z][\w+.-]*:)/i.test(v)) return v
      try {
        return new URL(v, opts.base).href
      } catch {
        return v
      }
    }
    root
      .querySelectorAll('a[href]')
      .forEach((a) => a.setAttribute('href', abs(a.getAttribute('href')) ?? ''))
    root
      .querySelectorAll('img[src]')
      .forEach((i) => i.setAttribute('src', abs(i.getAttribute('src')) ?? ''))
  }
  root.querySelectorAll('img').forEach((i) => {
    if (!i.getAttribute('src')?.trim()) i.remove()
  })
  // links to a place on the same page lead nowhere in the article
  root.querySelectorAll('a[href^="#"]').forEach(unwrap)

  wordLists(root)
  flattenLists(root)
  tidyTables(root)

  // spaces that do not break, from Word and web pages, become plain spaces
  const texts = doc.createTreeWalker(root, 0x4 /* text */)
  while (texts.nextNode()) {
    const t = texts.currentNode
    if (NBSP.test(t.textContent ?? '') && !t.parentElement?.closest('pre'))
      t.textContent = (t.textContent ?? '').replace(NBSP_ALL, ' ')
  }
  // empty paragraphs (Word's spacing)
  root.querySelectorAll('p').forEach((p) => {
    if (!p.textContent?.trim() && !p.querySelector('img')) p.remove()
  })
  return root
}

/** The same, as an HTML string (for the editor's paste). */
export function cleanHtmlString(html: string, opts: HtmlInOptions = {}): string {
  // ProseMirror's own HTML (copied inside the article) is already in shape
  if (/data-pm-slice/.test(html)) return html
  return cleanHtml(html, opts).innerHTML
}

/** HTML read into an article document. */
export function htmlToDoc(html: string, opts: HtmlInOptions = {}): PMNode {
  return PMDOMParser.fromSchema(documentSchema()).parse(cleanHtml(html, opts))
}

/** HTML written as the article's Markdown. */
export function htmlToMarkdown(html: string, opts: HtmlInOptions = {}): string {
  return docToMarkdown(htmlToDoc(html, opts).toJSON() as NodeJSON).markdown
}

/**
 * Whether HTML on the clipboard carries formatting. Code editors and terminals put plain lines
 * in <div>s and <span>s: their text (often Markdown) is the better copy.
 */
export function isFormattedHtml(html: string): boolean {
  return /<(p|h[1-6]|li|table|img|a|b|strong|em|i|s|del|strike|pre|blockquote)[\s>]/i.test(html)
}

/** Plain text pasted into the article, read as Markdown (with the editor's own schema). */
export function markdownSlice(text: string, s: Schema = documentSchema()): Slice {
  const doc = s.nodeFromJSON(markdownToDoc(text.replace(/\r\n?/g, '\n')))
  // one paragraph joins the line it is pasted into; anything more comes in as its own blocks
  return doc.childCount === 1 && doc.firstChild?.type.name === 'paragraph'
    ? Slice.maxOpen(doc.content)
    : new Slice(doc.content, 0, 0)
}

/** The article's Markdown as HTML, with addresses kept as written (for the HTML view). */
export function markdownToHtml(markdown: string): string {
  return renderBodyHtml(parseDocument(markdown, { raw: true }))
}
