// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  cleanHtmlString,
  htmlToMarkdown,
  isFormattedHtml,
  markdownSlice,
  markdownToHtml
} from '../src/core/doc/html'

const md = (html: string, page = false, base?: string): string =>
  htmlToMarkdown(html, { page, base })

describe('HTML into the article', () => {
  it('reads headings, paragraphs and inline formatting', () => {
    expect(
      md(
        '<h1>Tea</h1><p>Some <strong>bold</strong>, <em>italic</em>, <s>gone</s> and <code>x()</code>.</p><h3>Small</h3>'
      )
    ).toBe('# Tea\n\nSome **bold**, *italic*, ~~gone~~ and `x()`.\n\n### Small')
  })

  it('reads links and pictures, and makes relative addresses whole', () => {
    expect(md('<p>See <a href="https://example.com/a">the guide</a>.</p>')).toBe(
      'See [the guide](https://example.com/a).'
    )
    expect(
      md(
        '<p><a href="b.html">next</a> <img src="pics/cup.jpg" alt="A cup"></p>',
        true,
        'https://example.com/site/a.html'
      )
    ).toBe(
      '[next](https://example.com/site/b.html) ![A cup](https://example.com/site/pics/cup.jpg)'
    )
    expect(md('<p><img src="cup.jpg" alt="A cup"></p>', true, 'file:///C:/site/a.html')).toBe(
      '![A cup](file:///C:/site/cup.jpg)'
    )
    // links to the same page lead nowhere
    expect(md('<p><a href="#top">Back up</a></p>')).toBe('Back up')
  })

  it('keeps picture descriptions and addresses that look like numbers as written', () => {
    expect(md('<p><img src="123" alt=".2"></p>', false)).toBe('![.2](123)')
  })

  it('leaves out pictures held inside the HTML itself', () => {
    expect(md('<p>A<img src="data:image/png;base64,AAAA" alt="x">B</p>')).toBe('AB')
  })

  it('reads lists, flattening lists inside lists', () => {
    expect(md('<ul><li>One<ul><li>One a</li></ul></li><li>Two</li></ul>')).toBe(
      '- One\n- One a\n- Two'
    )
    expect(md('<ol start="3"><li><p>Three</p></li><li><p>Four</p><p>more</p></li></ol>')).toBe(
      // a line break in a list item is a space in the Markdown
      '3. Three\n4. Four more'
    )
  })

  it('reads tables, splitting merged cells', () => {
    expect(
      md(
        '<table><caption>Herbs</caption><tr><th>Herb</th><th>Time</th></tr><tr><td colspan="2">All</td></tr><tr><td rowspan="2">Mint</td><td>5</td></tr><tr><td>7</td></tr></table>'
      )
    ).toBe('Herbs\n\n| Herb | Time |\n| --- | --- |\n| All |  |\n| Mint | 5 |\n|  | 7 |')
  })

  it('reads a web page: only its article, without menus or scripts', () => {
    const page = `<!doctype html><html><head><title>T</title><style>p{}</style></head><body>
      <nav><a href="/">Home</a></nav>
      <article><h1>Real</h1><p>Body&nbsp;text.</p><script>alert(1)</script></article>
      <footer>© me</footer></body></html>`
    expect(md(page, true)).toBe('# Real\n\nBody text.')
  })

  it('reads Google Docs', () => {
    const gdocs =
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><h2 dir="ltr"><span>Heading</span></h2><p dir="ltr"><span style="font-weight:700;">Bold</span><span> and </span><span style="font-style:italic;">italic</span></p></b><br class="Apple-interchange-newline">'
    expect(md(gdocs)).toBe('## Heading\n\n**Bold** and *italic*')
  })

  it('reads Word lists and drops its empty paragraphs', () => {
    const word = `<p class=MsoNormal>Intro<o:p></o:p></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-.25in;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>Apples<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='text-indent:-.25in;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>Pears<o:p></o:p></p>
<p class=MsoListParagraphCxSpFirst style='mso-list:l1 level1 lfo2'><span style='mso-list:Ignore'>1.<span>&nbsp; </span></span>First</p>`
    expect(md(word)).toBe('Intro\n\n- Apples\n- Pears\n\n1. First')
  })

  it('keeps blocks it has no place for as paragraphs', () => {
    expect(
      md('<blockquote><p>Quoted</p></blockquote><hr><div>In a div</div><div>Another</div>')
    ).toBe('Quoted\n\nIn a div\n\nAnother')
  })

  it('reads code blocks with their spacing', () => {
    expect(md('<pre><code>a  =  1\n  b</code></pre>')).toBe('```\na  =  1\n  b\n```')
  })

  it('reads a linked picture', () => {
    const out = md(
      '<p><a href="https://example.com"><img src="https://example.com/a.png" alt="A"></a></p>'
    )
    expect(out).toContain('![A](https://example.com/a.png)')
  })

  it('tells formatted HTML from plain lines', () => {
    expect(isFormattedHtml('<div><span style="color:red">## Title</span></div>')).toBe(false)
    expect(isFormattedHtml('<meta charset="utf-8"><span>word</span>')).toBe(false)
    expect(isFormattedHtml('<p>Hi</p>')).toBe(true)
    expect(isFormattedHtml('<b>Hi</b>')).toBe(true)
  })

  it("leaves ProseMirror's own HTML alone", () => {
    const own = '<p data-pm-slice="1 1 []">a&nbsp;b</p>'
    expect(cleanHtmlString(own)).toBe(own)
  })
})

describe('HTML out of the article', () => {
  it('writes the article as HTML and reads it back the same', () => {
    const article =
      '# Tea\n\nSome **bold** and [a link](https://example.com).\n\n- One\n- Two\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n![Cup](file:///C:/pics/cup.jpg)'
    const html = markdownToHtml(article)
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('src="file:///C:/pics/cup.jpg"')
    expect(md(html)).toBe(article)
  })
})

describe('plain text pasted into the article', () => {
  it('is read as Markdown', () => {
    const s = markdownSlice('## Hi\n\nSome **bold**')
    expect(s.content.childCount).toBe(2)
    expect(s.content.firstChild?.type.name).toBe('heading')
    expect(s.content.lastChild?.textContent).toBe('Some bold')
  })
})
