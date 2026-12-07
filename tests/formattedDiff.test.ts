import { describe, expect, it } from 'vitest'
import { formattedDiff, type MarkedBlock, type MarkedInline } from '../src/core/text/formattedDiff'

/** A side written back as text with [-del-] / {+add+} marks around changed pieces. */
function show(blocks: MarkedBlock[], mark: [string, string]): string[] {
  const runs = (rs: MarkedInline[]): string =>
    rs
      .map((r) => {
        const t = r.br ? '⏎' : r.image ? `<img ${r.text}>` : r.bold ? `*${r.text}*` : r.text
        return r.changed ? `${mark[0]}${t}${mark[1]}` : t
      })
      .join('')
  return blocks.map((b) => {
    const head = b.changed ? '!' : ''
    if (b.type === 'list') return head + b.items.map((i) => `• ${runs(i)}`).join(' ')
    if (b.type === 'table')
      return head + [b.header, ...b.rows].map((r) => r.map(runs).join(' | ')).join(' / ')
    return head + (b.type === 'heading' ? `h${b.level} ` : '') + runs(b.inlines)
  })
}
const before = (a: string, b: string): string[] => show(formattedDiff(a, b).before, ['[-', '-]'])
const after = (a: string, b: string): string[] => show(formattedDiff(a, b).after, ['{+', '+}'])

describe('formattedDiff (before and after as the reader sees them)', () => {
  it('marks changed words, not Markdown marks', () => {
    const a = '## Brew **green** tea\n\nSteep it for three minutes.'
    const b = '## Brew **green** tea\n\nSteep it for two minutes.'
    expect(before(a, b)).toEqual(['h2 Brew *green* tea', 'Steep it for [-three-] minutes.'])
    expect(after(a, b)).toEqual(['h2 Brew *green* tea', 'Steep it for {+two+} minutes.'])
    expect(formattedDiff(a, b).changedPercent).toBe(22) // one word out, one in, beside 7 kept: 2 of 9
  })

  it('joins a run of changed words into one mark', () => {
    expect(after('the quick fox ran', 'the slow brown cat ran')).toEqual([
      'the {+slow brown cat+} ran'
    ])
  })

  it('counts a word that only gained formatting as changed', () => {
    expect(after('Use fresh water.', 'Use **fresh** water.')).toEqual(['Use {+*fresh*+} water.'])
    expect(formattedDiff('Use fresh water.', 'Use **fresh** water.').changedPercent).toBe(50)
  })

  it('marks new and removed blocks, lists and tables', () => {
    const a = '# Tea\n\n- Green\n- Black'
    const b = '# Tea\n\n- Green\n- Oolong\n\n| A | B |\n| --- | --- |\n| 1 | 2 |'
    expect(after(a, b)).toEqual([
      'h1 Tea',
      '• Green • {+Oolong+}',
      '!{+A+} | {+B+} / {+1+} | {+2+}'
    ])
    expect(before(a, b)).toEqual(['h1 Tea', '• Green • [-Black-]'])
  })

  it('marks a paragraph that became a heading', () => {
    const r = formattedDiff('Intro\n\nBody text.', '## Intro\n\nBody text.')
    expect(show(r.after, ['{+', '+}'])).toEqual(['!h2 Intro', 'Body text.'])
    expect(show(r.before, ['[-', '-]'])).toEqual(['!Intro', 'Body text.'])
  })

  it('handles pictures, line breaks and code', () => {
    const a = 'Look ![A cup](a.png)\nhere\n\n```\nx = 1\n```'
    const b = 'Look ![A mug](a.png)\nhere\n\n```\nx = 1\n```'
    expect(before(a, b)).toEqual(['Look [-<img A cup>-]⏎here', 'x = 1'])
    expect(after(a, b)).toEqual(['Look {+<img A mug>+}⏎here', 'x = 1'])
  })

  it('shows the same text unmarked', () => {
    const t = '# A\n\nSome **bold** text.'
    const r = formattedDiff(t, t)
    expect(r.changedPercent).toBe(0)
    expect(show(r.after, ['{+', '+}'])).toEqual(['h1 A', 'Some *bold* text.'])
  })
})
