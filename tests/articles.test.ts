import { describe, expect, it } from 'vitest'
import { rtfToText } from '../src/core/text/rtf'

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
