import { describe, expect, it } from 'vitest'
import { TokenMatcher, matchCase, parseMarTokens, serializeMarTokens } from '@core/tokens'
import { stripSpins, validate } from '@core/spintax'

const tokens = [
  { phrase: 'help', alternatives: ['aid', 'assist', 'support'] },
  { phrase: 'spend time with your family', alternatives: ['enjoy time with your loved ones'] },
  { phrase: 'spend time', alternatives: ['pass time'] },
  { phrase: "man's", alternatives: ["guy's"] }
]

describe('TokenMatcher', () => {
  const m = new TokenMatcher(tokens)

  it('replaces a phrase with a spin group, keeping the original first', () => {
    const r = m.apply('I can help you.')
    expect(r.text).toBe('I can {help|aid|assist|support} you.')
    expect(r.applied).toEqual([{ phrase: 'help', start: 6, end: 10 }])
  })

  it('prefers the longest phrase', () => {
    const r = m.apply('Please spend time with your family today.')
    expect(r.text).toBe(
      'Please {spend time with your family|enjoy time with your loved ones} today.'
    )
  })

  it('falls back to the shorter phrase', () => {
    expect(m.apply('Spend time wisely').text).toBe('{Spend time|Pass time} wisely')
  })

  it('matches case-insensitively and preserves capitalisation', () => {
    expect(m.apply('Help is here').text).toBe('{Help|Aid|Assist|Support} is here')
    expect(m.apply('HELP NOW').text).toBe('{HELP|AID|ASSIST|SUPPORT} NOW')
  })

  it('only matches whole words', () => {
    expect(m.apply('helpful helper').text).toBe('helpful helper')
  })

  it('does not match across punctuation or line breaks', () => {
    expect(m.apply('spend, time').text).toBe('spend, time')
    expect(m.apply('spend\ntime').text).toBe('spend\ntime')
  })

  it('handles apostrophes in phrases', () => {
    expect(m.apply("a man's world").text).toBe("a {man's|guy's} world")
    expect(m.apply('a man’s world').text).toBe('a {man’s|guy’s} world')
  })

  it('skips text already inside spin groups', () => {
    const r = m.apply('{we|I} help {you|people who help}')
    expect(r.text).toBe('{we|I} {help|aid|assist|support} {you|people who help}')
  })

  it('can be told to ignore existing spins', () => {
    const r = m.apply('{we help|us}', { skipInsideSpins: false })
    expect(r.text).toContain('{help|aid|assist|support}')
  })

  it('never touches protected phrases', () => {
    const r = m.apply('help desk and help', { protectedPhrases: ['help desk'] })
    expect(r.text).toBe('help desk and {help|aid|assist|support}')
  })

  it('produces valid spintax whose first option is the original text', () => {
    const src = 'We help people. Spend time with your family. Help!'
    const r = m.apply(src)
    expect(validate(r.text)).toEqual([])
    expect(stripSpins(r.text)).toBe(src)
  })

  it('handles an empty matcher and empty text', () => {
    expect(new TokenMatcher().apply('help').text).toBe('help')
    expect(m.apply('').text).toBe('')
  })

  it('is fast with tens of thousands of tokens', () => {
    const many = Array.from({ length: 30000 }, (_, i) => ({
      phrase: `word${i} thing${i % 50}`,
      alternatives: [`alt${i}`]
    }))
    many.push({ phrase: 'needle', alternatives: ['pin'] })
    const big = new TokenMatcher(many)
    const text = 'lorem ipsum dolor needle sit amet '.repeat(2000).trim()
    const t = Date.now()
    const r = big.apply(text)
    expect(r.applied).toHaveLength(2000)
    expect(Date.now() - t).toBeLessThan(1500)
  })
})

describe('matchCase', () => {
  it('keeps lowercase, capitalises, and upper-cases', () => {
    expect(matchCase('help', 'aid')).toBe('aid')
    expect(matchCase('Help', 'aid')).toBe('Aid')
    expect(matchCase('HELP', 'aid')).toBe('AID')
    expect(matchCase('I', 'me')).toBe('Me')
  })
})

describe('MAR token files', () => {
  it('parses phrase|alt|alt lines', () => {
    const r = parseMarTokens('help|aid|assist\r\n\r\nhi|hello\nbroken line\n')
    expect(r.tokens).toEqual([
      { phrase: 'help', alternatives: ['aid', 'assist'] },
      { phrase: 'hi', alternatives: ['hello'] }
    ])
    expect(r.skipped).toBe(1) // "broken line"; blank lines are not counted
  })

  it('merges duplicate phrases and drops duplicate alternatives', () => {
    const r = parseMarTokens('help|aid|AID|help\nHelp|assist|aid')
    expect(r.tokens).toEqual([{ phrase: 'help', alternatives: ['aid', 'assist'] }])
    expect(r.merged).toBe(1)
  })

  it('strips a BOM', () => {
    expect(parseMarTokens('﻿help|aid').tokens[0]?.phrase).toBe('help')
  })

  it('round-trips', () => {
    const r = parseMarTokens(serializeMarTokens(tokens))
    expect(r.tokens).toEqual(tokens)
  })
})
