import { describe, expect, it, vi } from 'vitest'
import {
  computeTarget,
  debounce,
  formatCount,
  titleFromName,
  wordAt,
  wordsWithRanges
} from '../src/renderer/lib/text'

describe('computeTarget (what the synonyms panel looks up)', () => {
  const sel = (text: string, from: number, to: number) => ({ from, to, text: text.slice(from, to) })

  it('uses the selected word or short phrase, without the spaces around it', () => {
    const t = 'The quick fox'
    expect(computeTarget(t, sel(t, 4, 9))).toEqual({ word: 'quick', from: 4, to: 9 })
    expect(computeTarget(t, sel(t, 3, 10))).toEqual({ word: 'quick', from: 4, to: 9 })
    expect(computeTarget(t, sel(t, 4, 13))).toEqual({ word: 'quick fox', from: 4, to: 13 })
  })

  it('uses the word under the cursor when nothing is selected', () => {
    const t = 'The quick fox'
    expect(computeTarget(t, sel(t, 6, 6))).toMatchObject({ word: 'quick', from: 4, to: 9 })
    expect(computeTarget(t, sel(t, 9, 9))).toMatchObject({ word: 'quick' })
  })

  it('ignores selections that are not a word or phrase', () => {
    const t = 'one two three four five six seven eight'
    expect(computeTarget(t, sel(t, 0, t.length))).toBeNull() // too many words
    expect(computeTarget('a\nb', sel('a\nb', 0, 3))).toBeNull() // spans lines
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
