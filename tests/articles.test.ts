import { describe, expect, it } from 'vitest'
import {
  STOP_WORDS,
  combineArticles,
  fillTemplate,
  findPlaceholders,
  generateFromTemplate,
  missingColumns,
  parseTemplateCsv,
  scanSpinnable,
  splitParagraphs,
  stripSpins,
  validate
} from '@core/spintax'
import { rtfToText } from '../src/core/text/rtf'

describe('combineArticles', () => {
  it('turns differing paragraphs into spin groups', () => {
    expect(combineArticles('A1\n\nB1', 'A2\n\nB1')).toBe('{A1|A2}\n\nB1')
  })

  it('adds a third article to existing groups', () => {
    const two = combineArticles('A1\n\nB1', 'A2\n\nB2')
    expect(two).toBe('{A1|A2}\n\n{B1|B2}')
    expect(combineArticles(two, 'A3\n\nB1')).toBe('{A1|A2|A3}\n\n{B1|B2}')
  })

  it('does not add duplicates, ignoring case and spacing', () => {
    expect(combineArticles('{A1|A2}', 'a2')).toBe('{A1|A2}')
    expect(combineArticles('Hello  world', 'hello world')).toBe('Hello  world')
  })

  it('keeps paragraphs that exist in only one article', () => {
    expect(combineArticles('A1\n\nB1\n\nC1', 'A2')).toBe('{A1|A2}\n\nB1\n\nC1')
    expect(combineArticles('A1', 'A2\n\nB2')).toBe('{A1|A2}\n\nB2')
  })

  it('escapes literal pipes so they do not become options', () => {
    const r = combineArticles('a | b', 'c')
    expect(validate(r)).toEqual([])
    expect(stripSpins(r)).toBe('a | b')
    expect(r).toBe('{a \\| b|c}')
  })

  it('handles Windows line endings and extra blank lines', () => {
    expect(splitParagraphs('A\r\n\r\n\r\n\r\nB  \r\n \r\nC')).toEqual(['A', 'B', 'C'])
  })

  it('wraps a partly spun paragraph as one option', () => {
    const r = combineArticles('The {big|large} dog', 'A huge hound')
    expect(r).toBe('{The {big|large} dog|A huge hound}')
    expect(validate(r)).toEqual([])
  })
})

describe('templates', () => {
  const csv = 'name;color;size\nSony x4;brown;big\nNokia E71;blue;small\n'

  it('parses the CSV', () => {
    const d = parseTemplateCsv(csv)
    expect(d.columns).toEqual(['name', 'color', 'size'])
    expect(d.rows).toEqual([
      { name: 'Sony x4', color: 'brown', size: 'big' },
      { name: 'Nokia E71', color: 'blue', size: 'small' }
    ])
  })

  it('detects commas and tabs too, and a BOM', () => {
    expect(parseTemplateCsv('﻿a,b\n1,2').rows[0]).toEqual({ a: '1', b: '2' })
    expect(parseTemplateCsv('a\tb\n1\t2').rows[0]).toEqual({ a: '1', b: '2' })
  })

  it('handles quoted values, short rows and blank lines', () => {
    const d = parseTemplateCsv('name,desc\n"A, B",x\n\nC\n')
    expect(d.rows).toEqual([
      { name: 'A, B', desc: 'x' },
      { name: 'C', desc: '' }
    ])
    expect(d.incompleteRows).toBe(1)
  })

  it('finds placeholders but not [spin] tags', () => {
    expect(findPlaceholders('[Name] and [color] and [name] [spin]a|b[/spin]')).toEqual([
      'Name',
      'color'
    ])
    expect(missingColumns('[name] [weight]', ['Name'])).toEqual(['weight'])
  })

  it('fills placeholders case-insensitively and leaves unknown ones', () => {
    expect(fillTemplate('The [Name] is [COLOR] [weight]', { name: 'X', color: 'red' })).toBe(
      'The X is red [weight]'
    )
    expect(fillTemplate('[spin]a|b[/spin] [name]', { name: 'X' })).toBe('[spin]a|b[/spin] X')
  })

  it('sets mode: one article per row, repeated', () => {
    const d = parseTemplateCsv(csv)
    const r = generateFromTemplate('The [name] is {nice|good|fine|great} in [color].', d, {
      mode: 'sets',
      count: 2,
      seed: 1
    })
    expect(r).toHaveLength(4)
    expect(r.map((a) => a.row)).toEqual([0, 1, 0, 1])
    expect(r[0]?.text).toContain('Sony x4')
    expect(r[1]?.text).toContain('Nokia E71')
    expect(r.every((a) => !a.text.includes('['))).toBe(true)
    expect(new Set(r.map((a) => a.text)).size).toBe(4)
  })

  it('random mode: the requested number of articles', () => {
    const d = parseTemplateCsv(csv)
    const r = generateFromTemplate('[name] {a|b}', d, { mode: 'random', count: 10, seed: 5 })
    expect(r).toHaveLength(10) // more than the 2 distinct spins, so spins are reused
    expect(r.every((a) => a.text.startsWith(d.rows[a.row]?.name as string))).toBe(true)
  })

  it('is repeatable with a seed and empty without rows', () => {
    const d = parseTemplateCsv(csv)
    const o = { mode: 'random', count: 3, seed: 'x' } as const
    expect(generateFromTemplate('[name] {a|b|c|d}', d, o)).toEqual(
      generateFromTemplate('[name] {a|b|c|d}', d, o)
    )
    expect(generateFromTemplate('x', { columns: [], rows: [], incompleteRows: 0 }, o)).toEqual([])
  })
})

describe('scanSpinnable', () => {
  const has = (set: string[]) => (p: string) => set.includes(p)
  const slice = (t: string, ranges: Array<{ start: number; end: number }>) =>
    ranges.map((r) => t.slice(r.start, r.end))

  it('finds words and prefers the longest phrase', () => {
    const t = 'The big dog will take care of quick things'
    const r = scanSpinnable(t, has(['big', 'take care', 'take', 'care', 'quick']))
    expect(slice(t, r)).toEqual(['big', 'take care', 'quick'])
  })

  it('skips stop words and very short words', () => {
    const t = 'it is a big go'
    expect(STOP_WORDS.has('is')).toBe(true)
    const singleWordsOnly = (p: string): boolean => !p.includes(' ')
    expect(slice(t, scanSpinnable(t, singleWordsOnly))).toEqual(['big'])
  })

  it('skips text inside spins and protected phrases', () => {
    const t = 'big {quick|fast} dog red widgets'
    const r = scanSpinnable(t, () => true, { protectedPhrases: ['red widgets'] })
    expect(slice(t, r)).toEqual(['big', 'dog'])
  })

  it('does not join words across punctuation or new lines', () => {
    const t = 'take, care\ntake care'
    expect(slice(t, scanSpinnable(t, has(['take care'])))).toEqual(['take care'])
    expect(scanSpinnable(t, has(['take care']))[0]?.start).toBe(11)
  })

  it('is case-insensitive in what it asks the dictionary', () => {
    const asked: string[] = []
    scanSpinnable('Take Care', (p) => (asked.push(p), false))
    expect(asked).toContain('take care')
  })
})

describe('rtfToText', () => {
  it('extracts paragraphs and ignores font tables', () => {
    const rtf = '{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\f0 Hello\\par World\\par}'
    expect(rtfToText(rtf)).toBe('Hello\nWorld')
  })

  it('decodes accents, unicode, quotes and tabs', () => {
    const rtf = "{\\rtf1\\ansi caf\\'e9 \\u8364? \\lquote hi\\rquote\\tab x}"
    expect(rtfToText(rtf)).toBe('café € ‘hi’\tx')
  })

  it('handles negative unicode values and escaped braces', () => {
    expect(rtfToText('{\\rtf1 \\u-10179?\\u-8704? \\{ok\\}}')).toContain('{ok}')
  })

  it('skips ignorable destinations', () => {
    expect(rtfToText('{\\rtf1 {\\*\\generator Word;}Visible}')).toBe('Visible')
  })

  it('returns empty text for garbage', () => {
    expect(rtfToText('')).toBe('')
    expect(rtfToText('{\\rtf1 }')).toBe('')
  })
})
