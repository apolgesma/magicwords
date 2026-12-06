import { describe, expect, it } from 'vitest'
import { locateExcerpt } from '../src/core/ai/locate'

describe('locateExcerpt', () => {
  const article =
    '# Tea\n\nTea is a drink. It is made from leaves.\n\nBrewing takes {five|5} minutes. Use fresh water.'

  it('finds a quoted sentence and returns its place in the editor text', () => {
    const r = locateExcerpt(article, 'Tea is a drink.')
    expect(r).not.toBeNull()
    expect(article.slice(r?.from, r?.to)).toBe('Tea is a drink.')
  })

  it('finds text that sits across a spin, using the first option', () => {
    const r = locateExcerpt(article, 'Brewing takes five minutes.')
    expect(article.slice(r?.from, r?.to)).toBe('Brewing takes {five|5} minutes.')
  })

  it('tolerates different spacing and line breaks in the quote', () => {
    const r = locateExcerpt(article, 'It is   made\nfrom leaves.')
    expect(article.slice(r?.from, r?.to)).toBe('It is made from leaves.')
  })

  it('treats straight and curly quotes alike', () => {
    const src = 'She said it’s a "great" drink for everyone.'
    expect(locateExcerpt(src, "She said it's a “great” drink")).not.toBeNull()
  })

  it('does not guess: not found, too short, or ambiguous give null', () => {
    expect(locateExcerpt(article, 'Coffee is a drink.')).toBeNull()
    expect(locateExcerpt(article, 'Tea')).toBeNull()
    expect(
      locateExcerpt('Repeat this sentence. Repeat this sentence.', 'Repeat this sentence.')
    ).toBeNull()
  })

  it('does not let special characters in the quote break the search', () => {
    const src = 'Costs are $5 (about 4.50 euros) [approx.] today.'
    const r = locateExcerpt(src, 'Costs are $5 (about 4.50 euros) [approx.] today.')
    expect(r).toEqual({ from: 0, to: src.length })
  })
})
