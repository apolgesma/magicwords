import { describe, expect, it } from 'vitest'
import { changedPercent, wordDiff, type DiffOp } from '../src/core/text/diff'
import { encodeAiError, readIpcError } from '../src/shared/aiError'

const rebuild = (ops: DiffOp[], keep: Array<DiffOp['type']>): string =>
  ops
    .filter((o) => keep.includes(o.type))
    .map((o) => o.text)
    .join('')

describe('wordDiff', () => {
  it('returns nothing for empty text and one piece for identical text', () => {
    expect(wordDiff('', '')).toEqual([])
    expect(wordDiff('same text', 'same text')).toEqual([{ type: 'same', text: 'same text' }])
  })

  it('shows a replaced word', () => {
    expect(wordDiff('The quick fox', 'The fast fox')).toEqual([
      { type: 'same', text: 'The ' },
      { type: 'del', text: 'quick' },
      { type: 'add', text: 'fast' },
      { type: 'same', text: ' fox' }
    ])
  })

  it('shows insertions and deletions', () => {
    expect(wordDiff('a b c', 'a b x c')).toContainEqual({ type: 'add', text: 'x ' })
    expect(wordDiff('a b x c', 'a b c')).toContainEqual({ type: 'del', text: 'x ' })
    expect(wordDiff('', 'new text')).toEqual([{ type: 'add', text: 'new text' }])
    expect(wordDiff('old text', '')).toEqual([{ type: 'del', text: 'old text' }])
  })

  it('always rebuilds both sides exactly', () => {
    const pairs: Array<[string, string]> = [
      [
        'The quick brown fox jumps over the lazy dog.',
        'A fast brown fox leaps over the sleepy dog!'
      ],
      ['one\n\ntwo\n\nthree', 'one\n\n2\n\nthree and more'],
      ['  leading and trailing  ', 'leading and trailing'],
      ['a a a a', 'a a'],
      ['Tab\tseparated words', 'Tab separated words']
    ]
    for (const [a, b] of pairs) {
      const ops = wordDiff(a, b)
      expect(rebuild(ops, ['same', 'del'])).toBe(a)
      expect(rebuild(ops, ['same', 'add'])).toBe(b)
    }
  })

  it('rebuilds both sides for many random edits', () => {
    let seed = 7
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const vocab = ['alpha', 'beta', 'gamma', 'delta', 'eps', 'zeta', 'eta']
    for (let t = 0; t < 200; t++) {
      const a = Array.from(
        { length: Math.floor(rnd() * 25) },
        () => vocab[Math.floor(rnd() * vocab.length)]
      ).join(' ')
      const words = a.split(' ').filter(Boolean)
      for (let k = 0; k < 4; k++) {
        const at = Math.floor(rnd() * (words.length + 1))
        if (rnd() < 0.5) words.splice(at, 1)
        else words.splice(at, 0, vocab[Math.floor(rnd() * vocab.length)] as string)
      }
      const b = words.join(' ')
      const ops = wordDiff(a, b)
      expect(rebuild(ops, ['same', 'del'])).toBe(a)
      expect(rebuild(ops, ['same', 'add'])).toBe(b)
    }
  })

  it('does not merge different kinds of change', () => {
    const ops = wordDiff('x y z', 'x q z')
    for (let i = 1; i < ops.length; i++) expect(ops[i]?.type).not.toBe(ops[i - 1]?.type)
  })

  it('copes with very long texts without hanging', () => {
    const a = Array.from({ length: 6000 }, (_, i) => `word${i}`).join(' ')
    const b = Array.from({ length: 6000 }, (_, i) => `term${i}`).join(' ')
    const t = Date.now()
    const ops = wordDiff(a, b)
    expect(Date.now() - t).toBeLessThan(2000)
    expect(rebuild(ops, ['same', 'del'])).toBe(a)
    expect(rebuild(ops, ['same', 'add'])).toBe(b)
  })

  it('is quick on a long text with a few changes', () => {
    const base = Array.from({ length: 2500 }, (_, i) => `w${i % 97}`)
    const changed = [...base]
    changed[1200] = 'CHANGED'
    changed[40] = 'EARLY'
    const t = Date.now()
    const ops = wordDiff(base.join(' '), changed.join(' '))
    expect(Date.now() - t).toBeLessThan(3000)
    expect(ops.filter((o) => o.type !== 'same')).toHaveLength(4)
  })

  it('measures how much changed', () => {
    expect(changedPercent(wordDiff('a b c d', 'a b c d'))).toBe(0)
    expect(changedPercent(wordDiff('a b c d', 'a b x d'))).toBe(40) // 2 of 5 words
    expect(changedPercent([])).toBe(0)
  })
})

describe('error text across the page boundary', () => {
  it('carries the code and message through', () => {
    const e = new Error(encodeAiError('spend-limit', 'Over the limit.'))
    expect(readIpcError(e)).toEqual({ code: 'spend-limit', message: 'Over the limit.' })
  })

  it("removes Electron's wrapper text", () => {
    const wrapped = new Error(
      `Error invoking remote method 'mw:aiEdit': Error: ${encodeAiError('auth', 'Key rejected.')}`
    )
    expect(readIpcError(wrapped)).toEqual({ code: 'auth', message: 'Key rejected.' })
  })

  it('handles plain errors and other values', () => {
    expect(readIpcError(new Error("Error invoking remote method 'x': Error: boom"))).toEqual({
      code: 'unknown',
      message: 'boom'
    })
    expect(readIpcError('text')).toEqual({ code: 'unknown', message: 'text' })
    expect(readIpcError(new Error(encodeAiError('bad-reply', 'multi\nline'))).message).toBe(
      'multi\nline'
    )
  })
})
