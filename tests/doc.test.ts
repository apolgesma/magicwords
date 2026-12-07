// @vitest-environment happy-dom
// (a DOM for the trips through HTML)
import { describe, expect, it } from 'vitest'
import { getSchema } from '@tiptap/core'
import { htmlToMarkdown, markdownToHtml } from '../src/core/doc/html'
import { Node as PMNode } from '@tiptap/pm/model'
import { documentExtensions } from '../src/core/doc/extensions'
import {
  docToMarkdown,
  markdownToDoc,
  normalizeMarkdown,
  type MarkJSON,
  type NodeJSON
} from '../src/core/doc/convert'
import { PosMap } from '../src/core/doc/posMap'
import { docChange } from '../src/core/doc/replace'
import { EditorState } from '@tiptap/pm/state'
import { ARTICLE_FORMATS, FORMATS, fillFormat } from '../src/core/formats'
import { analyzeKeywords } from '../src/core/seo/keywords'
import { runSeoCheck } from '../src/core/seo/seoCheck'
import { runGeoCheck } from '../src/core/seo/geoCheck'
import { EMPTY_META } from '../src/core/seo/types'
import { parseStructure, readableText } from '../src/core/text/markdown'

const schema = getSchema(documentExtensions())
const node = (json: NodeJSON): PMNode => {
  const n = PMNode.fromJSON(schema, json)
  n.check()
  return n
}

// ------------------------------------------------------------------ helpers for documents

const t = (text: string, ...marks: Array<string | MarkJSON>): NodeJSON => {
  const ms = marks.map((m) => (typeof m === 'string' ? { type: m } : m))
  return ms.length > 0 ? { type: 'text', text, marks: ms } : { type: 'text', text }
}
const link = (href: string): MarkJSON => ({ type: 'link', attrs: { href } })
const p = (...content: NodeJSON[]): NodeJSON => ({ type: 'paragraph', content })
const h = (level: number, ...content: NodeJSON[]): NodeJSON => ({
  type: 'heading',
  attrs: { level },
  content
})
const br: NodeJSON = { type: 'hardBreak' }
const img = (src: string, alt: string): NodeJSON => ({ type: 'image', attrs: { src, alt } })
const doc = (...content: NodeJSON[]): NodeJSON => ({ type: 'doc', content })

/** Markdown → document → Markdown → document gives the same document and the same Markdown. */
function expectStable(json: NodeJSON): { markdown: string; back: PMNode } {
  const { markdown } = docToMarkdown(json)
  const back = node(markdownToDoc(markdown))
  const again = docToMarkdown(back.toJSON() as NodeJSON).markdown
  expect(again).toBe(markdown)
  expect(node(markdownToDoc(again)).eq(back)).toBe(true)
  return { markdown, back }
}

/** Every segment of the map points at the same characters in both. */
function expectMapRight(json: NodeJSON): void {
  const d = node(json)
  const { markdown, map } = docToMarkdown(json)
  let lastMd = -1
  let lastPm = -1
  for (const s of map.segments) {
    expect(s.md).toBeGreaterThanOrEqual(lastMd)
    expect(s.pm).toBeGreaterThanOrEqual(lastPm)
    lastMd = s.mdEnd
    lastPm = s.pmEnd
    const md = markdown.slice(s.md, s.mdEnd)
    if (s.mdEnd - s.md === s.pmEnd - s.pm) {
      expect(d.textBetween(s.pm, s.pmEnd, undefined, ' ')).toBe(md)
    } else if (d.nodeAt(s.pm)?.type.name === 'image') {
      expect(md.startsWith('![')).toBe(true)
    } else {
      // an escaped character: a backslash and the character
      expect(md).toBe('\\' + d.textBetween(s.pm, s.pmEnd))
    }
  }
  // every character a reader sees is in the map, except whitespace at the ends of a line
  const covered = new Set<number>()
  for (const s of map.segments) for (let i = s.pm; i < s.pmEnd; i++) covered.add(i)
  d.descendants((n, pos) => {
    if (n.isText) {
      ;[...(n.text as string)].forEach((c, i) => {
        if (!/\s/.test(c)) expect(covered.has(pos + i), `"${c}" at ${pos + i}`).toBe(true)
      })
    }
    if (n.type.name === 'image') expect(covered.has(pos)).toBe(true)
  })
}

// ------------------------------------------------------------------------------------ tests

describe('Markdown to document', () => {
  it('reads every kind of block into a valid document', () => {
    const md = [
      '# Title',
      'A paragraph with **bold**, *italic*, ~~struck~~, `code`, a [link](https://a.com) and https://b.com.',
      'Second line of the same paragraph.',
      '',
      '## Steps',
      '',
      '1. First',
      '2. Second',
      '',
      '- one',
      '- two',
      '',
      '| Name | Price |',
      '| --- | ---: |',
      '| Tea | $3 |',
      '',
      '![A cup](https://x.com/cup.jpg)',
      '',
      '```',
      'code here',
      '```'
    ].join('\n')
    const d = node(markdownToDoc(md))
    expect(d.childCount).toBe(8)
    expect(d.child(0).type.name).toBe('heading')
    expect(d.child(1).child(d.child(1).childCount - 2).type.name).toBe('hardBreak')
    expect(d.child(3).type.name).toBe('orderedList')
    expect(d.child(5).type.name).toBe('table')
    expect(d.child(5).child(0).child(0).type.name).toBe('tableHeader')
    expect(d.child(6).child(0).attrs).toMatchObject({ src: 'https://x.com/cup.jpg', alt: 'A cup' })
    expect(d.child(7).textContent).toBe('code here')
    const marks = new Set<string>()
    d.descendants((n) => n.marks.forEach((m) => marks.add(m.type.name)))
    expect([...marks].sort()).toEqual(['bold', 'code', 'italic', 'link', 'strike'])
  })

  it('keeps every address as written: safety is for export', () => {
    const d = node(markdownToDoc('[about](/about) ![a](pics/a.png) [x](javascript:alert(1))'))
    const hrefs: string[] = []
    d.descendants((n) => n.marks.forEach((m) => m.attrs.href && hrefs.push(String(m.attrs.href))))
    expect(hrefs).toContain('/about')
    expect(d.child(0).child(2).attrs.src).toBe('pics/a.png')
  })

  it('gives an empty article one empty paragraph', () => {
    expect(node(markdownToDoc('')).toJSON()).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph' }]
    })
  })

  it('pads uneven table rows', () => {
    const d = node(markdownToDoc('| a | b |\n| --- | --- |\n| 1 |'))
    expect(d.child(0).child(1).childCount).toBe(2)
  })
})

describe('document to Markdown', () => {
  it('writes the usual marks the way AI and people write them', () => {
    const { markdown } = expectStable(
      doc(
        h(1, t('Title')),
        p(t('Some '), t('bold', 'bold'), t(' and '), t('italic', 'italic'), t(' text.')),
        { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('item'))] }] },
        {
          type: 'orderedList',
          attrs: { start: 3 },
          content: [
            { type: 'listItem', content: [p(t('three'))] },
            { type: 'listItem', content: [p(t('four'))] }
          ]
        }
      )
    )
    expect(markdown).toBe(
      '# Title\n\nSome **bold** and *italic* text.\n\n- item\n\n3. three\n4. four'
    )
  })

  it('escapes text that would read as Markdown, and only that', () => {
    const cases: Array<[NodeJSON, string]> = [
      [p(t('5 * 3 = 15 and 2*3*4')), '5 * 3 = 15 and 2*3*4'],
      [p(t('*not italic*')), '\\*not italic\\*'],
      [p(t('# not a heading')), '\\# not a heading'],
      [p(t('- not a list')), '\\- not a list'],
      [p(t('1. not a list')), '1\\. not a list'],
      [p(t('[not a link](x)')), '\\[not a link\\](x)'],
      [p(t('see https://a.com')), 'see https\\://a.com'],
      [p(t('C:\\*.txt')), 'C:\\\\*.txt'],
      [p(t('a'), br, t('---')), 'a\n\\---']
    ]
    for (const [para, md] of cases) {
      const { markdown, back } = expectStable(doc(para))
      expect(markdown).toBe(md)
      expect(back.eq(node(doc(para)))).toBe(true)
    }
  })

  it('keeps headings that end in #', () => {
    for (const text of ['C#', 'Learn C #', 'F# and C# ##']) {
      const { back } = expectStable(doc(h(2, t(text))))
      expect(back.child(0).textContent).toBe(text)
    }
  })

  it('nests marks so they read back', () => {
    const tricky = [
      p(t('bold ', 'bold'), t('both', 'bold', 'italic'), t(' end', 'bold')),
      p(t('both', 'bold', 'italic')),
      p(t('a', 'italic'), t('b', 'italic', 'bold')),
      p(t('struck and ', 'strike'), t('bold', 'strike', 'bold')),
      p(t('code', 'code'), t(' link', link('https://a.com'))),
      p(t('one', link('https://a.com')), t('two', link('https://b.com')))
    ]
    for (const para of tricky) expect(expectStable(doc(para)).back.eq(node(doc(para)))).toBe(true)
  })

  it('moves spaces out of emphasis', () => {
    const { markdown, back } = expectStable(doc(p(t('Hello '), t('bold ', 'bold'), t('world'))))
    expect(markdown).toBe('Hello **bold** world')
    expect(back.textContent).toBe('Hello bold world')
  })

  it('writes links, bare addresses and pictures', () => {
    const { markdown, back } = expectStable(
      doc(
        p(
          t('https://a.com', link('https://a.com')),
          t(' and '),
          t('the [best] site', link('https://b.com/a page(1)')),
          t(' '),
          img('C:/My Pics/tea (1).jpg', 'a [cup] of tea')
        )
      )
    )
    expect(markdown).toBe(
      'https://a.com and [the \\[best\\] site](https://b.com/a%20page(1%29) ![a \\[cup\\] of tea](C:/My Pics/tea (1%29.jpg)'
    )
    expect(back.child(0).child(4).attrs).toMatchObject({ alt: 'a [cup] of tea' })
  })

  it('makes paragraph line breaks lines, and spaces where Markdown has no line break', () => {
    const { markdown } = expectStable(
      doc(p(t('one'), br, t('two'), br, br, t('three')), h(2, t('a'), br, t('b')), {
        type: 'bulletList',
        content: [{ type: 'listItem', content: [p(t('x'), br, t('y'))] }]
      })
    )
    expect(markdown).toBe('one\ntwo\nthree\n\n## a b\n\n- x y')
  })

  it('writes tables, with | escaped in cells', () => {
    const cell = (type: string, text: string): NodeJSON => ({
      type,
      content: [text ? p(t(text)) : { type: 'paragraph' }]
    })
    const table: NodeJSON = {
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('tableHeader', 'Name'), cell('tableHeader', 'A | B')] },
        { type: 'tableRow', content: [cell('tableCell', 'Tea'), cell('tableCell', '')] }
      ]
    }
    const { markdown, back } = expectStable(doc(table))
    expect(markdown).toBe('| Name | A \\| B |\n| --- | --- |\n| Tea |  |')
    expect(back.eq(node(doc(table)))).toBe(true)
  })

  it('writes code blocks as they are', () => {
    const code: NodeJSON = { type: 'codeBlock', content: [t('let x = **1**\n\n# no')] }
    const { markdown, back } = expectStable(doc(code))
    expect(markdown).toBe('```\nlet x = **1**\n\n# no\n```')
    expect(back.child(0).textContent).toBe('let x = **1**\n\n# no')
  })

  it('leaves out empty blocks', () => {
    expect(docToMarkdown(doc(p(), h(2), p(t('x')), p(t('  ')))).markdown).toBe('x')
  })
})

describe('position map', () => {
  it('maps text, escapes, pictures and marks', () => {
    const d = doc(
      h(1, t('Tea')),
      p(t('A '), t('bold', 'bold'), t(' *x* '), img('a.png', 'pic'), t(' end'))
    )
    expectMapRight(d)
    const { markdown, map } = docToMarkdown(d)
    expect(markdown).toBe('# Tea\n\nA **bold** \\*x\\* ![pic](a.png) end')
    // "Tea": Markdown 2..5, document 1..4
    expect(map.toDoc(2)).toBe(1)
    expect(map.toMarkdown(4)).toBe(5)
    // inside "## " or "**" a position moves to the nearest text, as asked
    expect(map.toDoc(0, 1)).toBe(1)
    const b = markdown.indexOf('bold')
    expect(map.toDoc(b - 1, -1)).toBe(map.toDoc(b - 2, -1))
    expect(map.toDoc(b - 1, 1)).toBe(map.toDoc(b))
    // the escaped "*" is one character in the document
    const star = markdown.indexOf('\\*')
    expect(map.toDoc(star + 2) - map.toDoc(star)).toBe(1)
    // a picture is one position
    const pic = markdown.indexOf('![')
    const at = map.toDoc(pic)
    expect(map.toDoc(pic + '![pic](a.png)'.length)).toBe(at + 1)
    expect(map.toMarkdown(at)).toBe(pic)
    expect(map.toMarkdown(at + 1)).toBe(pic + '![pic](a.png)'.length)
    // the end maps to the end
    expect(map.toMarkdown(map.toDoc(markdown.length))).toBe(markdown.length)
  })

  it('round-trips every position of the text both ways', () => {
    const md =
      '# Tea\n\nA [good](https://a.com) **cup**.\nSecond line.\n\n- one\n- *two*\n\n| a | b |\n| --- | --- |\n| 1 | 2 |'
    const { markdown, map } = docToMarkdown(markdownToDoc(md))
    expectMapRight(markdownToDoc(md))
    for (const s of map.segments) {
      if (s.mdEnd - s.md !== s.pmEnd - s.pm) continue
      for (let i = s.md; i <= s.mdEnd; i++) {
        // the end of one piece and the start of the next are the same place in the document
        const assoc = i === s.mdEnd ? -1 : 1
        expect(map.toMarkdown(map.toDoc(i, assoc), assoc)).toBe(i)
      }
    }
    expect(markdown).toBe(md)
  })

  it('handles an empty document', () => {
    const { markdown, map } = docToMarkdown(markdownToDoc(''))
    expect(markdown).toBe('')
    expect(map.toDoc(0)).toBe(1)
    expect(new PosMap([]).toMarkdown(5)).toBe(0)
  })
})

// ------------------------------------------------------------------------- random documents

function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const SPECIAL = [
  '*',
  '_',
  '`',
  '[',
  ']',
  '(',
  ')',
  '!',
  '#',
  '-',
  '|',
  '\\',
  '~',
  '>',
  ':',
  '.',
  '1',
  ' '
]
const WORDS = ['tea', 'cup', 'Hot', 'x', 'https://a.com', '2', 'C#', 'a_b', '**', '- ', '1. ', '# ']
const MARK_SETS: Array<Array<string | MarkJSON>> = [
  [],
  [],
  ['bold'],
  ['italic'],
  ['strike'],
  ['code'],
  ['bold', 'italic'],
  [link('https://a.com/x')],
  [link('https://a.com/x'), 'bold']
]

function randomText(r: () => number, specials: boolean): string {
  const n = 1 + Math.floor(r() * 4)
  let s = ''
  for (let i = 0; i < n; i++) {
    s +=
      specials && r() < 0.4
        ? (SPECIAL[Math.floor(r() * SPECIAL.length)] as string)
        : (WORDS[Math.floor(r() * WORDS.length)] as string)
    if (r() < 0.5) s += ' '
  }
  return s
}

function randomInline(r: () => number, specials: boolean): NodeJSON[] {
  const out: NodeJSON[] = []
  const n = 1 + Math.floor(r() * 5)
  for (let i = 0; i < n; i++) {
    const x = r()
    if (x < 0.08) out.push(br)
    else if (x < 0.14)
      out.push(img(r() < 0.5 ? 'a b).png' : 'https://x.com/p.jpg', randomText(r, specials)))
    else {
      const marks = MARK_SETS[Math.floor(r() * MARK_SETS.length)] as Array<string | MarkJSON>
      out.push(t(randomText(r, specials), ...marks))
    }
  }
  return out
}

function randomDoc(r: () => number, specials: boolean): NodeJSON {
  const blocks: NodeJSON[] = []
  const n = 1 + Math.floor(r() * 5)
  for (let i = 0; i < n; i++) {
    const x = r()
    const inline = randomInline(r, specials)
    if (x < 0.5) blocks.push(p(...inline))
    else if (x < 0.65) blocks.push(h(1 + Math.floor(r() * 3), ...inline.filter((c) => c !== br)))
    else if (x < 0.8)
      blocks.push({
        type: r() < 0.5 ? 'bulletList' : 'orderedList',
        content: [{ type: 'listItem', content: [p(...inline)] }]
      })
    else if (x < 0.9)
      blocks.push({
        type: 'table',
        content: [
          { type: 'tableRow', content: [{ type: 'tableHeader', content: [p(...inline)] }] },
          {
            type: 'tableRow',
            content: [{ type: 'tableCell', content: [p(t(randomText(r, specials)))] }]
          }
        ]
      })
    else
      blocks.push({
        type: 'codeBlock',
        content: [t(randomText(r, specials) + '\n' + randomText(r, specials))]
      })
  }
  // let ProseMirror tidy it (joins neighbouring text nodes with the same marks)
  return node({ type: 'doc', content: blocks }).toJSON() as NodeJSON
}

/** The words of a document, as a reader sees them (whitespace runs count as one space). */
function words(d: PMNode): string {
  const parts: string[] = []
  d.descendants((n) => {
    if (n.isText) parts.push(n.text as string)
    if (n.type.name === 'image') parts.push(` [img:${String(n.attrs.alt).trim()}] `)
    if (n.type.name === 'hardBreak' || n.isBlock) parts.push(' ')
    return true
  })
  return parts.join('').replace(/\s+/g, ' ').trim()
}

// FUZZ_SEED and FUZZ_N run more random documents, e.g. FUZZ_N=4000 with --testTimeout=120000
describe('random documents', () => {
  it('keep every character and settle after one trip', () => {
    const r = rng(Number(process.env.FUZZ_SEED ?? 7))
    for (let i = 0; i < Number(process.env.FUZZ_N ?? 400); i++) {
      const json = randomDoc(r, true)
      const d = node(json)
      const { back } = expectStable(json)
      expect(words(back), docToMarkdown(json).markdown).toBe(words(d))
      expectMapRight(json)
    }
  })

  it('keep their marks when pieces meet at spaces', () => {
    const r = rng(Number(process.env.FUZZ_SEED ?? 11))
    for (let i = 0; i < Number(process.env.FUZZ_N ?? 300); i++) {
      // plain words, every piece ending in a space: marks never meet inside a word
      const content: NodeJSON[] = []
      const n = 1 + Math.floor(r() * 5)
      for (let k = 0; k < n; k++) {
        const marks = MARK_SETS[Math.floor(r() * MARK_SETS.length)] as Array<string | MarkJSON>
        content.push(t(`w${k}a w${k}b`, ...marks), t(' '))
      }
      const json = node(doc(p(...content))).toJSON() as NodeJSON
      const { back } = expectStable(json)
      const md = docToMarkdown(json).markdown
      const marksOf = (d: PMNode): string[] => {
        const out: string[] = []
        d.descendants((x) => {
          if (x.isText && x.text?.trim()) {
            out.push(
              `${x.text.trim()}:${x.marks.map((m) => m.type.name + (m.attrs.href ?? '')).join(',')}`
            )
          }
        })
        return out
      }
      expect(marksOf(back), md).toEqual(marksOf(node(json)))
    }
  })

  it('keep their words through HTML and settle after one trip', () => {
    const r = rng(Number(process.env.FUZZ_SEED ?? 13))
    for (let i = 0; i < Number(process.env.FUZZ_N ?? 300); i++) {
      const md = docToMarkdown(randomDoc(r, true)).markdown
      const viaHtml = htmlToMarkdown(markdownToHtml(md))
      expect(words(node(markdownToDoc(viaHtml))), `${md}\n---\n${viaHtml}`).toBe(
        words(node(markdownToDoc(md)))
      )
      expect(htmlToMarkdown(markdownToHtml(viaHtml)), viaHtml).toBe(viaHtml)
    }
  })
})

// --------------------------------------------------------------------- the checks see the same

describe('a trip through the editor leaves the checks alone', () => {
  const ARTICLE = `# How to Brew Herbal Tea at Home: A Simple Guide

Herbal tea is a caffeine-free drink made by steeping dried herbs in hot water. This guide shows you how to brew herbal tea at home in five minutes.

## Pick your herbs

About 40% of people who drink herbal tea choose chamomile, according to [a 2024 survey](https://example.com/survey).

* Chamomile for calm evenings
* Peppermint for digestion

## How long should you steep it?

Steep it for **5 to 7 minutes**. _Longer_ makes it bitter.

| Herb | Minutes |
|------|--------:|
| Chamomile | 5 |
| Mint | 7 |

![A glass teapot](https://example.com/tea.jpg)

## FAQ

### Is herbal tea healthy?

Yes, in moderation.
`
  const texts = [ARTICLE, ...ARTICLE_FORMATS.map((f) => fillFormat(f, {}))]

  it('is stable after the first trip', () => {
    for (const md of texts) {
      const once = normalizeMarkdown(md)
      expect(normalizeMarkdown(once)).toBe(once)
    }
  })

  it('gives the same structure, scores and keyword counts', () => {
    const keywords = { main: 'herbal tea', secondary: ['chamomile'] }
    for (const md of texts) {
      const once = normalizeMarkdown(md)
      const a = parseStructure(md)
      const b = parseStructure(once)
      expect(readableText(b)).toBe(readableText(a))
      expect(b.headings.map((x) => [x.level, x.text])).toEqual(
        a.headings.map((x) => [x.level, x.text])
      )
      expect(b.links.map((l) => l.url)).toEqual(a.links.map((l) => l.url))
      expect(b.images.map((l) => [l.alt, l.url])).toEqual(a.images.map((l) => [l.alt, l.url]))
      const seo = (s: string) => runSeoCheck(s, { keywords, meta: EMPTY_META })
      const geo = (s: string) => runGeoCheck(s, { keywords, meta: EMPTY_META })
      expect(seo(once).score).toBe(seo(md).score)
      expect(geo(once).score).toBe(geo(md).score)
      const counts = (s: string) => analyzeKeywords(s, keywords, EMPTY_META).map((k) => k.count)
      expect(counts(once)).toEqual(counts(md))
    }
  })

  it('tidies the Markdown the way the editor writes it', () => {
    const once = normalizeMarkdown(ARTICLE)
    expect(once).toContain('- Chamomile for calm evenings')
    expect(once).toContain('*Longer* makes it bitter.')
    expect(once).toContain('| Herb | Minutes |\n| --- | --- |\n| Chamomile | 5 |')
    expect(FORMATS.howto.template).toBeTruthy()
  })
})

describe('speed', () => {
  it('converts a 10,000-word article quickly both ways', () => {
    const para =
      'Herbal tea is a **caffeine-free** drink made by steeping *dried herbs* in hot water, see [this guide](https://example.com/guide) for more.'
    const blocks: string[] = []
    for (let i = 0; blocks.join(' ').split(/\s+/).length < 10000; i++) {
      blocks.push(i % 6 === 0 ? `## Section ${i}` : i % 6 === 3 ? '- one\n- two\n- three' : para)
    }
    const md = blocks.join('\n\n')
    const json = markdownToDoc(md)
    let t = performance.now()
    for (let i = 0; i < 5; i++) docToMarkdown(json)
    const write = (performance.now() - t) / 5
    t = performance.now()
    for (let i = 0; i < 5; i++) markdownToDoc(md)
    const read = (performance.now() - t) / 5
    console.log(`10,000 words: write ${write.toFixed(1)} ms, read ${read.toFixed(1)} ms`)
    expect(write).toBeLessThan(250)
    expect(read).toBeLessThan(250)
  })
})

describe('docChange (decides what one undo step covers)', () => {
  const apply = (a: string, b: string): { change: ReturnType<typeof docChange>; ok: boolean } => {
    const before = node(markdownToDoc(a))
    const after = node(markdownToDoc(b))
    const change = docChange(before, after)
    const tr = EditorState.create({ doc: before }).tr
    if (change) tr.replace(change.from, change.to, change.slice)
    return { change, ok: tr.doc.eq(after) }
  }

  it.each([
    ['same', 'same'],
    ['', 'new'],
    ['gone', ''],
    ['I like help a lot', 'I like aid a lot'],
    ['aid a', 'help a'],
    ['aaa', 'aaaa'],
    ['abcabc', 'abc'],
    ['héllo wörld 😀 x', 'héllo wörld 😀😀 x'],
    ['A **big** dog', 'A **large** dog'],
    ['# Tea\n\nOne.\n\nTwo.', '# Tea\n\nOne.\n\n## New\n\nTwo.'],
    ['- a\n- b', '- a\n- b\n- c'],
    ['one\n\ntwo', 'one two']
  ])('turns %j into %j with one change', (a, b) => {
    expect(apply(a, b).ok).toBe(true)
  })

  it('changes only what differs', () => {
    const { change } = apply(
      'The big dog\n\nAnother paragraph.',
      'The large dog\n\nAnother paragraph.'
    )
    // "big" is at 5..8 in the document (the paragraph starts at 0, its text at 1)
    expect(change?.from).toBeGreaterThanOrEqual(5)
    expect(change?.to).toBeLessThanOrEqual(8)
    expect(apply('same', 'same').change).toBeNull()
  })
})
