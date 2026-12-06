import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import mammoth from 'mammoth'
import { inlineText, parseDocument, parseInline, safeUrl } from '../src/core/export/document'
import { renderBodyHtml, renderHtmlDocument, renderPlainText } from '../src/core/export/render'

vi.mock('electron', () => ({ BrowserWindow: class {}, dialog: {} }))
const { buildExport, exportFileName } = await import('../src/main/articleExport')
const { safeFileName } = await import('../src/main/reportExport')

const ARTICLE = `# Brew Better Tea

Tea is **simple** to make, and *good* for you. See [the guide](https://example.com/guide) or https://example.org.
A second line in the same paragraph.

## Steps

1. Boil the water
2. Steep for **five** minutes

- Chamomile
- Peppermint

| Tea | Minutes |
| --- | ------- |
| Green | 3 |
| Black | 5 |

\`\`\`
code <stays> as is
\`\`\`

![A cup of tea](https://example.com/cup.jpg)`

describe('parseInline', () => {
  it('reads emphasis, code, links and bare addresses', () => {
    expect(parseInline('a **b** *c* ~~d~~ `e`')).toEqual([
      { text: 'a ' },
      { text: 'b', bold: true },
      { text: ' ' },
      { text: 'c', italic: true },
      { text: ' ' },
      { text: 'd', strike: true },
      { text: ' ' },
      { text: 'e', code: true }
    ])
    expect(parseInline('see [**the** guide](https://x.com/a)')).toEqual([
      { text: 'see ' },
      { text: 'the', bold: true, href: 'https://x.com/a' },
      { text: ' guide', href: 'https://x.com/a' }
    ])
    // a full stop after an address is not part of it
    expect(parseInline('Go to https://x.com/a.')).toEqual([
      { text: 'Go to ' },
      { text: 'https://x.com/a', href: 'https://x.com/a' },
      { text: '.' }
    ])
  })

  it('keeps only safe links', () => {
    expect(safeUrl('javascript:alert(1)')).toBeUndefined()
    expect(safeUrl('file:///c:/x')).toBeUndefined()
    expect(safeUrl('mailto:a@b.c')).toBe('mailto:a@b.c')
    expect(parseInline('[click](javascript:alert(1))').some((r) => r.href)).toBe(false)
    expect(parseInline('[click](javascript:void)')).toEqual([{ text: 'click' }])
    // a picture next to the exported file is kept; a script or data address is not
    expect(parseInline('![x](relative.jpg)')).toEqual([
      { text: 'x', image: { src: 'relative.jpg' } }
    ])
    expect(parseInline('![x](javascript:alert(1))').some((r) => r.image)).toBe(false)
    expect(parseInline('![x](data:image/png;base64,AAAA)')).toEqual([])
  })

  it('leaves spintax and lone stars alone', () => {
    expect(inlineText(parseInline('a {b|c} d * e 2*3*4'))).toBe('a {b|c} d * e 2*3*4')
    expect(inlineText(parseInline('snake_case_name'))).toBe('snake_case_name')
  })
})

describe('parseDocument', () => {
  const blocks = parseDocument(ARTICLE)

  it('finds every kind of block', () => {
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'paragraph',
      'heading',
      'list',
      'list',
      'table',
      'code',
      'paragraph'
    ])
  })

  it('keeps line breaks inside a paragraph', () => {
    const p = blocks[1]
    expect(p?.type === 'paragraph' && p.inlines.some((r) => r.br)).toBe(true)
  })

  it('tells numbered lists from bullets and keeps the first number', () => {
    expect(blocks[3]).toMatchObject({ type: 'list', ordered: true, start: 1 })
    expect(blocks[4]).toMatchObject({ type: 'list', ordered: false })
    expect(parseDocument('3. c\n4. d')[0]).toMatchObject({ ordered: true, start: 3 })
  })

  it('reads table headers and rows', () => {
    const t = blocks[5]
    if (t?.type !== 'table') throw new Error('no table')
    expect(t.header.map(inlineText)).toEqual(['Tea', 'Minutes'])
    expect(t.rows.map((r) => r.map(inlineText))).toEqual([
      ['Green', '3'],
      ['Black', '5']
    ])
  })

  it('handles Windows line ends and an empty article', () => {
    expect(parseDocument('# A\r\n\r\nB')).toHaveLength(2)
    expect(parseDocument('')).toEqual([])
  })
})

describe('web page', () => {
  it('escapes the article text', () => {
    const html = renderBodyHtml(parseDocument('A <script>alert("x")</script> & co'))
    expect(html).toBe('<p>A &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co</p>')
  })

  it('writes real headings, lists, links and tables', () => {
    const html = renderBodyHtml(parseDocument(ARTICLE))
    expect(html).toContain('<h1>Brew Better Tea</h1>')
    expect(html).toContain('<strong>simple</strong>')
    expect(html).toContain('<a href="https://example.com/guide">the guide</a>')
    expect(html).toContain('<ol>')
    expect(html).toContain('<li>Steep for <strong>five</strong> minutes</li>')
    expect(html).toContain('<th>Tea</th>')
    expect(html).toContain('<pre><code>code &lt;stays&gt; as is</code></pre>')
    expect(html).toContain('<img src="https://example.com/cup.jpg" alt="A cup of tea" />')
    expect(renderBodyHtml(parseDocument('4. four'))).toContain('<ol start="4">')
  })

  it('puts the page details in the head, with the byline under the title', () => {
    const page = renderHtmlDocument(parseDocument(ARTICLE), {
      fallbackTitle: 'file',
      meta: {
        metaTitle: 'Tea "guide"',
        metaDescription: 'How to <brew> tea',
        author: 'Sam',
        datePublished: '2026-01-02'
      }
    })
    expect(page).toMatch(/^<!doctype html>/)
    expect(page).toContain('<title>Tea &quot;guide&quot;</title>')
    expect(page).toContain('<meta name="description" content="How to &lt;brew&gt; tea" />')
    expect(page).toMatch(/<\/h1>\n<p class="byline">By Sam · <time datetime="2026-01-02">/)
  })

  it('falls back to the # title, then the file name', () => {
    expect(renderHtmlDocument(parseDocument(ARTICLE), { fallbackTitle: 'x' })).toContain(
      '<title>Brew Better Tea</title>'
    )
    expect(renderHtmlDocument(parseDocument('Just text'), { fallbackTitle: 'my-file' })).toContain(
      '<title>my-file</title>'
    )
  })
})

describe('plain text', () => {
  it('removes the Markdown marks and writes links out', () => {
    const txt = renderPlainText(parseDocument(ARTICLE))
    expect(txt).not.toMatch(/[#*`]/)
    expect(txt).toContain('Brew Better Tea\n\nTea is simple to make')
    expect(txt).toContain('the guide (https://example.com/guide)')
    expect(txt).toContain('or https://example.org.') // a bare address is not written twice
    expect(txt).toContain('1. Boil the water\n2. Steep for five minutes')
    expect(txt).toContain('- Chamomile')
    expect(txt).toContain('Green\t3')
    expect(txt).toContain('[Image: A cup of tea]')
  })
})

describe('export files', () => {
  it('builds a Word document Word can read back', async () => {
    const buf = await buildExport({
      format: 'docx',
      name: 'tea',
      title: 'Tea',
      text: ARTICLE,
      meta: { author: 'Sam' }
    })
    expect(Buffer.isBuffer(buf)).toBe(true)
    const b = buf as Buffer
    expect(b.subarray(0, 2).toString()).toBe('PK') // a .docx is a zip file
    const dir = mkdtempSync(join(tmpdir(), 'mw-docx-'))
    try {
      const path = join(dir, 'tea.docx')
      writeFileSync(path, b)
      const { value: html } = await mammoth.convertToHtml({ path })
      expect(html).toContain('<h1>Brew Better Tea</h1>')
      expect(html).toContain('<h2>Steps</h2>')
      expect(html).toContain('<strong>simple</strong>')
      expect(html).toContain('<a href="https://example.com/guide">the guide</a>')
      expect(html).toMatch(/<ol><li>Boil the water<\/li>/)
      expect(html).toMatch(/<ul><li>Chamomile<\/li>/)
      expect(html).toContain('<table>')
      expect(html).not.toContain('**')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('writes the other formats as text', async () => {
    const md = await buildExport({ format: 'md', name: 'a', title: 'a', text: '# A' })
    expect(md).toBe('# A\n')
    const tags = await buildExport({ format: 'spintags', name: 'a', title: 'a', text: '{a|b} c' })
    expect(tags).toBe('[spin]a|b[/spin] c')
    const txt = await buildExport({ format: 'txt', name: 'a', title: 'a', text: '# A\n\n**b**' })
    expect(txt).toBe('A\n\nb\n')
  })

  it('suggests a safe file name with the right extension', () => {
    expect(exportFileName({ format: 'docx', name: 'My: "Tea" guide?' })).toBe('My Tea guide.docx')
    expect(exportFileName({ format: 'spintags', name: 'tea' })).toBe('tea-spin-tags.txt')
    expect(exportFileName({ format: 'html', name: '' })).toBe('article.html')
    expect(safeFileName('tea.txt', 'md', 'x')).toBe('tea.md')
    expect(safeFileName('v2.5 notes', 'md', 'x')).toBe('v2.5 notes.md') // a dot in a title stays
    expect(safeFileName('CON', 'txt', 'x')).toBe('CON-file.txt')
    expect(safeFileName('end. ', 'txt', 'x')).toBe('end.txt')
  })
})
