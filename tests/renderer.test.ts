import { describe, expect, it, vi } from 'vitest'
import { diffChange } from '../src/renderer/editor/spinEditor'
import {
  computeTarget,
  debounce,
  formatCount,
  titleFromName,
  wordAt,
  wordsWithRanges
} from '../src/renderer/lib/text'

const apply = (a: string, c: { from: number; to: number; insert: string }): string =>
  a.slice(0, c.from) + c.insert + a.slice(c.to)

describe('diffChange (decides what one undo step covers)', () => {
  it.each([
    ['same', 'same'],
    ['', 'new'],
    ['gone', ''],
    ['I like help a lot', 'I like {help|aid} a lot'],
    ['{help|aid} a', 'help a'],
    ['aaa', 'aaaa'],
    ['abcabc', 'abc'],
    ['héllo wörld 😀 x', 'héllo wörld 😀😀 x']
  ])('turns %j into %j with one change', (a, b) => {
    const c = diffChange(a, b)
    expect(apply(a, c)).toBe(b)
  })

  it('changes only what differs', () => {
    // wrapping a word inserts the braces and options, and leaves the surrounding text alone
    const before = 'The big dog'
    const c = diffChange(before, 'The {big|large} dog')
    expect(c.from).toBeGreaterThanOrEqual(4)
    expect(c.to).toBeLessThanOrEqual(7)
    expect(apply(before, c)).toBe('The {big|large} dog')
    // a one-character edit is a one-character change
    expect(diffChange('abcdef', 'abXdef')).toEqual({ from: 2, to: 3, insert: 'X' })
  })

  it('does nothing when text is equal', () => {
    expect(diffChange('abc', 'abc')).toEqual({ from: 3, to: 3, insert: '' })
  })
})

describe('computeTarget (what the synonyms panel looks up)', () => {
  const sel = (text: string, from: number, to: number) => ({ from, to, text: text.slice(from, to) })

  it('uses the selected word', () => {
    const t = 'The quick fox'
    expect(computeTarget(t, sel(t, 4, 9))).toEqual({ word: 'quick', from: 4, to: 9, options: null })
  })

  it('uses the word under the cursor when nothing is selected', () => {
    const t = 'The quick fox'
    expect(computeTarget(t, sel(t, 6, 6))).toMatchObject({ word: 'quick', from: 4, to: 9 })
    expect(computeTarget(t, sel(t, 9, 9))).toMatchObject({ word: 'quick' })
  })

  it('looks up the original word of a selected spin group', () => {
    const t = 'The {quick|fast} fox'
    const g = computeTarget(t, sel(t, 4, 16))
    expect(g).toMatchObject({ word: 'quick', options: ['quick', 'fast'] })
  })

  it('treats the cursor inside a group as the whole group', () => {
    const t = 'The {quick|fast} fox'
    expect(computeTarget(t, sel(t, 12, 12))).toMatchObject({ word: 'quick', from: 4, to: 16 })
  })

  it('looks up the original when one option is selected', () => {
    const t = 'The {quick|fast} fox'
    expect(computeTarget(t, sel(t, 11, 15))).toMatchObject({
      word: 'quick',
      options: ['quick', 'fast']
    })
  })

  it('ignores selections that are not a word or phrase', () => {
    const t = 'one two three four five six seven eight'
    expect(computeTarget(t, sel(t, 0, t.length))).toBeNull() // too many words
    expect(computeTarget('a\nb', sel('a\nb', 0, 3))).toBeNull() // spans lines
    expect(computeTarget('x {', sel('x {', 1, 3))).toBeNull() // stray brace
    expect(computeTarget('  ', sel('  ', 1, 1))).toBeNull()
  })
})

describe('text helpers', () => {
  it('formatCount', () => {
    expect(formatCount(1234567n)).toBe('1,234,567')
    expect(formatCount(4n ** 100n)).toMatch(/^1\.6\d?e\+60$/)
  })
  it('titleFromName', () => {
    expect(titleFromName('My Article.docx')).toBe('My Article')
    expect(titleFromName('.hidden')).toBe('.hidden')
    expect(titleFromName('')).toBe('Untitled')
  })
  it('wordAt / wordsWithRanges', () => {
    expect(wordAt("it's fine", 2)).toEqual({ from: 0, to: 4, word: "it's" })
    expect(wordAt('a  b', 2)).toBeNull()
    expect(wordsWithRanges('Hi there').map((w) => w.word)).toEqual(['Hi', 'there'])
  })
  it('debounce waits and can be cancelled', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const d = debounce(fn, 100)
    d()
    d()
    vi.advanceTimersByTime(99)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2)
    expect(fn).toHaveBeenCalledTimes(1)
    d()
    d.cancel()
    vi.advanceTimersByTime(500)
    expect(fn).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
})
