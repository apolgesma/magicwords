import { describe, expect, it } from 'vitest'
import { parseStructure, readableText, stripInline } from '../src/core/text/markdown'
import {
  countSyllables,
  isPassive,
  overusedWords,
  readability,
  sentenceRanges,
  wordList
} from '../src/core/text/readability'
import { flattenSpintax, hasSpintax } from '../src/core/text/legacySpintax'

describe('parseStructure', () => {
  const doc = `# The Title

Intro paragraph with a [link](https://a.com/x) and ![a cat](cat.png).
Second line of the same paragraph.

## First heading

- one
- two
  continued
- three

### Sub heading

1. step one
2. step two

| a | b |
|---|---|
| 1 | 2 |

\`\`\`
# not a heading
\`\`\`

Last paragraph. See https://example.com/page too.`

  const s = parseStructure(doc)

  it('finds headings with levels and the title', () => {
    expect(s.headings.map((h) => [h.level, h.text])).toEqual([
      [1, 'The Title'],
      [2, 'First heading'],
      [3, 'Sub heading']
    ])
    expect(s.title).toBe('The Title')
  })

  it('joins wrapped lines into one paragraph and strips inline markup', () => {
    expect(s.paragraphs[0]?.text).toBe(
      'Intro paragraph with a link and . Second line of the same paragraph.'
    )
    expect(s.paragraphs).toHaveLength(2)
  })

  it('finds lists, with continuation lines', () => {
    expect(s.lists).toHaveLength(2)
    expect(s.lists[0]?.items).toEqual(['one', 'two continued', 'three'])
    expect(s.lists[1]?.items).toEqual(['step one', 'step two'])
  })

  it('finds tables and ignores code', () => {
    expect(s.tables).toHaveLength(1)
    expect(s.headings.some((h) => h.text === 'not a heading')).toBe(false)
    expect(readableText(s)).not.toContain('not a heading')
  })

  it('finds links (including bare URLs once) and images with alt text', () => {
    expect(s.links.map((l) => l.url)).toEqual(['https://a.com/x', 'https://example.com/page'])
    expect(s.images).toEqual([expect.objectContaining({ alt: 'a cat', url: 'cat.png' })])
  })

  it('keeps offsets into the original text', () => {
    const h = s.headings[1]
    expect(doc.slice(h?.from, h?.to)).toBe('## First heading')
  })

  it('handles empty and heading-less text', () => {
    expect(parseStructure('').blocks).toEqual([])
    expect(parseStructure('just words').title).toBeNull()
    expect(parseStructure('#nospace').headings).toEqual([])
  })

  it('stripInline', () => {
    expect(stripInline('**bold** and *it* and `code` and [t](u) ~~x~~')).toBe(
      'bold and it and code and t x'
    )
    expect(stripInline('snake_case_name 2*3*4')).toBe('snake_case_name 2*3*4')
  })
})

describe('sentenceRanges', () => {
  const split = (t: string): string[] => sentenceRanges(t).map((s) => s.text)

  it('splits on . ! ?', () => {
    expect(split('One. Two! Three? Four.')).toEqual(['One.', 'Two!', 'Three?', 'Four.'])
  })
  it('does not split on abbreviations, initials or decimals', () => {
    expect(split('Dr. Smith met J. Doe at 3.5 percent. Done.')).toEqual([
      'Dr. Smith met J. Doe at 3.5 percent.',
      'Done.'
    ])
    expect(split('Use e.g. apples. Then stop.')).toEqual(['Use e.g. apples.', 'Then stop.'])
  })
  it('treats line breaks as boundaries and keeps closing quotes', () => {
    expect(split('First line\nSecond line')).toEqual(['First line', 'Second line'])
    expect(split('He said "stop." Then left.')).toEqual(['He said "stop."', 'Then left.'])
  })
  it('keeps positions', () => {
    const t = 'Alpha beta. Gamma delta.'
    const r = sentenceRanges(t)
    expect(t.slice(r[1]?.from, r[1]?.to)).toBe('Gamma delta.')
  })
  it('handles text with no punctuation and empty text', () => {
    expect(split('no end')).toEqual(['no end'])
    expect(split('')).toEqual([])
    expect(split('...')).toEqual([])
  })
})

describe('readability', () => {
  it('counts syllables', () => {
    const c = (w: string): number => countSyllables(w)
    expect([
      c('cat'),
      c('table'),
      c('little'),
      c('make'),
      c('walked'),
      c('beautiful'),
      c('the')
    ]).toEqual([1, 2, 2, 1, 1, 3, 1])
    expect(c('')).toBe(0)
  })

  it('scores simple text as easy and dense text as hard', () => {
    const easy = readability('The cat sat on the mat. The dog ran to the park. We like to play.')
    const hard = readability(
      'Notwithstanding considerable organizational inefficiencies, institutional stakeholders systematically underestimated multidimensional implementation complexities.'
    )
    expect(easy.ease).toBeGreaterThan(90)
    expect(hard.ease).toBeLessThan(0)
    expect(easy.label).toBe('very easy')
    expect(easy.avgSentenceLength).toBeCloseTo(5.7, 0)
  })

  it('handles empty text', () => {
    expect(readability('')).toMatchObject({ words: 0, sentences: 0, ease: 0 })
  })
})

describe('passive voice', () => {
  it.each([
    'The ball was thrown by the boy.',
    'Mistakes were made.',
    'The report has been written.',
    'It is often called a fox.',
    'The window got broken.'
  ])('detects passive: %s', (s) => expect(isPassive(s)).toBe(true))

  it.each([
    'The boy threw the ball.',
    'I am tired today.',
    'She was excited to go.',
    'We are happy.',
    'The deadline is tomorrow.'
  ])('ignores active or adjectival: %s', (s) => expect(isPassive(s)).toBe(false))
})

describe('overusedWords', () => {
  const filler = Array.from(
    { length: 120 },
    (_, i) => `word${String.fromCharCode(97 + (i % 26))}${i}`
  ).join(' ')
  it('reports words that dominate the text', () => {
    const text = `${filler} ${'garden '.repeat(10)}`
    expect(overusedWords(text).map((w) => w.word)).toEqual(['garden'])
  })
  it('ignores keywords, stop words and short texts', () => {
    const text = `${filler} ${'garden '.repeat(10)} ${'the '.repeat(20)}`
    expect(overusedWords(text, { keywords: ['garden tools'] })).toEqual([])
    expect(overusedWords('garden garden garden garden garden garden garden')).toEqual([])
  })
  it('wordList', () => {
    expect(wordList("it's a well-known fact")).toEqual(["it's", 'a', 'well-known', 'fact'])
  })
})

describe('old spintax', () => {
  it('only counts {a|b} groups on one line as spintax', () => {
    expect(hasSpintax('A {big|large} dog.')).toBe(true)
    expect(hasSpintax('Code { x } and a | pipe.')).toBe(false)
    expect(hasSpintax('{a\n|b}')).toBe(false)
    expect(hasSpintax('')).toBe(false)
  })

  it('keeps the first option of every group, nested too', () => {
    expect(flattenSpintax('A {big|large|huge} dog.')).toBe('A big dog.')
    expect(flattenSpintax('{The {quick|fast} fox|A dog} ran.')).toBe('The quick fox ran.')
    expect(flattenSpintax('{|optional} word')).toBe(' word')
  })

  it('turns escapes into plain characters and leaves stray marks alone', () => {
    expect(flattenSpintax('a \\{b\\} c\\|d \\\\ {x|y}')).toBe('a {b} c|d \\ x')
    expect(flattenSpintax('a | b } c')).toBe('a | b } c')
    expect(flattenSpintax('end {open|rest')).toBe('end open')
  })
})
