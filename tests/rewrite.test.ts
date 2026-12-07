import { describe, expect, it } from 'vitest'
import type { PromptSpec } from '../src/core/ai/prompts'
import { assembleRewrite, usableParts, type RewritePart } from '../src/core/ai/rewrite'
import type { AiRunner, RunResult } from '../src/main/ai/client'
import { AiError } from '../src/main/ai/errors'
import { AiTasks, REWRITE_PART_WORDS } from '../src/main/ai/tasks'

const part = (text: string, from: number, to: number, result: string | null): RewritePart => ({
  from,
  to,
  original: text.slice(from, to),
  result,
  warnings: []
})

describe('assembleRewrite', () => {
  const text = 'One two.\n\nThree four.\n\nFive six.'
  const parts = [
    part(text, 0, 8, 'Uno dos.'),
    part(text, 10, 21, 'Tres cuatro.'),
    part(text, 23, 32, null)
  ]

  it('replaces only the accepted parts and keeps the text between them', () => {
    expect(assembleRewrite(text, parts, new Set([0]))).toBe('Uno dos.\n\nThree four.\n\nFive six.')
    expect(assembleRewrite(text, parts, new Set([0, 1, 2]))).toBe(
      'Uno dos.\n\nTres cuatro.\n\nFive six.'
    )
    expect(assembleRewrite(text, parts, new Set())).toBe(text)
  })

  it("keeps the part's own leading and trailing spacing", () => {
    const t = 'Intro\n\n  Body text.\n'
    const p = [part(t, 7, t.length, '\nNew body.  ')]
    expect(assembleRewrite(t, p, new Set([0]))).toBe('Intro\n\n  New body.\n')
  })

  it('ignores overlapping or stale parts', () => {
    const p = [part(text, 0, 21, 'A.'), part(text, 10, 21, 'B.'), part(text, 30, 99, 'C.')]
    expect(assembleRewrite(text, p, new Set([0, 1, 2]))).toBe('A.\n\nFive six.')
  })

  it('accepts every part that has a result by default', () => {
    expect([...usableParts(parts)]).toEqual([0, 1])
  })
})

/** Answers each request from a function; every request is kept. */
class Scripted implements AiRunner {
  calls: PromptSpec[] = []
  constructor(private readonly answer: (spec: PromptSpec, n: number) => string | Error) {}
  async run(spec: PromptSpec): Promise<RunResult> {
    this.calls.push(spec)
    const a = this.answer(spec, this.calls.length)
    if (a instanceof Error) throw a
    return {
      text: a,
      usage: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 },
      costUsd: 0.01,
      model: 'claude-sonnet-5-5',
      stopReason: 'end_turn'
    }
  }
}

const sentText = (spec: PromptSpec): string =>
  /<text>\n([\s\S]*)\n<\/text>/.exec(spec.user)?.[1] ?? ''
/** a rewrite that really changes the wording */
const swap = (t: string): string =>
  t
    .replace(/\bwords\b/g, 'terms')
    .replace(/\bquick\b/g, 'swift')
    .replace(/\bline\b/g, 'row')
const shout = (spec: PromptSpec): string => `<result>${swap(sentText(spec))}</result>`

/** an article of `n` paragraphs that each fill most of one part */
function article(n: number): string {
  const words = Math.floor(REWRITE_PART_WORDS * 0.8)
  return Array.from({ length: n }, (_, p) =>
    Array.from({ length: words / 10 }, () => `paragraph ${p} has some words in this line.`).join(
      ' '
    )
  ).join('\n\n')
}

describe('rewriteArticle', () => {
  it('rewrites a long article part by part and reports progress', async () => {
    const text = article(3)
    const runner = new Scripted(shout)
    const progress: Array<[number, number]> = []
    const r = await new AiTasks(runner).rewriteArticle(
      { text, action: 'paraphrase' },
      { onProgress: (d, t) => progress.push([d, t]) }
    )
    expect(r.parts).toHaveLength(3)
    expect(runner.calls).toHaveLength(3)
    expect(r.stopped).toBe(false)
    expect(r.costUsd).toBeCloseTo(0.03)
    expect(progress).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
      [3, 3]
    ])
    expect(assembleRewrite(text, r.parts, usableParts(r.parts))).toBe(swap(text))
  })

  it('marks a part whose answer cannot be used and goes on with the rest', async () => {
    const text = article(2)
    // part 1 comes back unchanged twice (refused by the check); part 2 is fine
    const runner = new Scripted((spec, n) =>
      n <= 2 ? `<result>${sentText(spec)}</result>` : shout(spec)
    )
    const r = await new AiTasks(runner).rewriteArticle({ text, action: 'paraphrase' })
    expect(r.parts[0]?.result).toBeNull()
    expect(r.parts[0]?.problem).toMatch(/unchanged/)
    expect(r.parts[1]?.result).toBe(swap(r.parts[1]?.original ?? ''))
    expect([...usableParts(r.parts)]).toEqual([1])
  })

  it('keeps the finished parts when the job stops halfway', async () => {
    const text = article(3)
    const runner = new Scripted((spec, n) =>
      n === 2
        ? new AiError('spend-limit', 'This would go over your monthly AI limit.')
        : shout(spec)
    )
    const r = await new AiTasks(runner).rewriteArticle({ text, action: 'paraphrase' })
    expect(r.stopped).toBe(true)
    expect(runner.calls).toHaveLength(2)
    expect(r.parts.map((p) => p.result !== null)).toEqual([true, false, false])
    expect(r.parts[1]?.problem).toMatch(/monthly AI limit/)
    expect(r.parts[2]?.problem).toBe(r.parts[1]?.problem)
  })

  it('says the job was cancelled when it was', async () => {
    const runner = new Scripted((spec, n) =>
      n === 2 ? new AiError('cancelled', 'Cancelled.') : shout(spec)
    )
    const r = await new AiTasks(runner).rewriteArticle({ text: article(2), action: 'paraphrase' })
    expect(r.parts[1]?.problem).toMatch(/cancelled/)
  })

  it('passes the error on when nothing was done yet', async () => {
    const runner = new Scripted(() => new AiError('auth', 'The API key was refused.'))
    await expect(
      new AiTasks(runner).rewriteArticle({ text: article(2), action: 'paraphrase' })
    ).rejects.toMatchObject({ code: 'auth' })
    expect(runner.calls).toHaveLength(1)
  })

  it('fails when no part could be used', async () => {
    const runner = new Scripted((spec) => `<result>${sentText(spec)}</result>`)
    await expect(
      new AiTasks(runner).rewriteArticle({ text: 'Short text here.', action: 'paraphrase' })
    ).rejects.toMatchObject({ code: 'bad-reply' })
  })
})
