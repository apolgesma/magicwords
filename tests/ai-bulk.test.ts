import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startFakeAnthropic, type FakeAnthropic } from '../scripts/fakeAnthropic.mjs'
import { MAX_BULK } from '../src/core/ai/bulkInput'
import { CheckError } from '../src/core/checks/errors'
import type { Brief } from '../src/core/ai/prompts'
import { wordList } from '../src/core/text/readability'
import { AiClient } from '../src/main/ai/client'
import { BulkRunner, FLAG_BELOW, type ArticleGenerator, type BulkState } from '../src/main/ai/bulk'
import { AiError } from '../src/main/ai/errors'
import { DEFAULT_AI_SETTINGS } from '../src/main/ai/settings'
import { AiTasks, type GeneratedArticle, type TaskOptions } from '../src/main/ai/tasks'
import { LibraryUsageSink } from '../src/main/ai/usage'
import { Library } from '../src/main/db/library'
import { GOOD_ARTICLE, GOOD_META, WEAK_ARTICLE } from './fixtures/articles'

function article(keyword: string, markdown = GOOD_ARTICLE, cost = 0.02): GeneratedArticle {
  return {
    title: `${keyword} guide`,
    markdown,
    metaTitle: `Meta title for ${keyword}`,
    metaDescription: GOOD_META.metaDescription,
    faq: [],
    words: wordList(markdown).length,
    warnings: [],
    costUsd: cost
  }
}

interface Call {
  brief: Brief
  opts: TaskOptions
}
class Gen implements ArticleGenerator {
  calls: Call[] = []
  constructor(
    public fn: (
      brief: Brief,
      opts: TaskOptions,
      n: number
    ) => Promise<GeneratedArticle> | GeneratedArticle
  ) {}
  async generateArticle(
    input: { brief: Brief; onStep?: (l: string) => void },
    opts: TaskOptions = {}
  ): Promise<GeneratedArticle> {
    this.calls.push({ brief: input.brief, opts })
    input.onStep?.('Working')
    return this.fn(input.brief, opts, this.calls.length)
  }
}

const defer = <T = void>(): { promise: Promise<T>; resolve(v: T): void } => {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
const until = async (fn: () => boolean, ms = 3000): Promise<void> => {
  const t0 = Date.now()
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const tick = (ms = 40): Promise<void> => new Promise((r) => setTimeout(r, ms))

let lib: Library
let projectId: number
let sleeps: number[]
let updates: BulkState[]

beforeEach(() => {
  lib = new Library(':memory:')
  projectId = lib.createProject('Bulk').id
  sleeps = []
  updates = []
})

const runner = (gen: ArticleGenerator): BulkRunner =>
  new BulkRunner({
    generator: gen,
    library: lib,
    protectedFor: () => ['Acme'],
    sleep: async (ms) => void sleeps.push(ms),
    onUpdate: (s) => updates.push(s)
  })

const start = (
  r: BulkRunner,
  keywords: string[],
  extra: { maxCostUsd?: number; words?: number } = {}
): void =>
  r.start({
    items: keywords.map((keyword) => ({ keyword })),
    defaults: { audience: 'beginners', tone: 'friendly', words: extra.words ?? 400 },
    projectId,
    maxCostUsd: extra.maxCostUsd
  })

describe('BulkRunner: a normal run', () => {
  it('writes every article, saves each to the library and checks it', async () => {
    const gen = new Gen((b) => article(b.keyword))
    const r = runner(gen)
    start(r, ['herbal tea', 'green tea', 'black tea'])
    const s = await r.whenIdle()
    expect(s.phase).toBe('finished')
    expect(s.items.map((i) => i.status)).toEqual(['done', 'done', 'done'])
    expect(
      lib
        .listArticles(projectId)
        .map((a) => a.title)
        .sort()
    ).toEqual(['black tea guide', 'green tea guide', 'herbal tea guide'])
    const first = s.items[0]
    expect(first?.articleId).toBeGreaterThan(0)
    expect(first?.seo).toBeGreaterThan(60)
    expect(first?.geo).toBeGreaterThan(60)
    expect(s.costUsd).toBeCloseTo(0.06, 6)
    // the saved article has its search-result details
    expect(lib.getArticle(first?.articleId ?? 0)?.meta.metaTitle).toBe('Meta title for herbal tea')
  })

  it('adds the run’s custom instructions to every article, and a row’s own after them', async () => {
    const gen = new Gen((b) => article(b.keyword))
    const r = runner(gen)
    r.start({
      items: [{ keyword: 'a' }, { keyword: 'b', instructions: 'Mention Leeds.' }],
      defaults: { audience: '', tone: '', words: 400, instructions: 'Use British spelling.' },
      projectId
    })
    const s = await r.whenIdle()
    expect(gen.calls.map((c) => c.brief.instructions)).toEqual([
      'Use British spelling.',
      'Use British spelling.\n\nMention Leeds.'
    ])
    // the run's view shows both, so the report can say which articles had their own
    expect(s.instructions).toBe('Use British spelling.')
    expect(s.items.map((i) => i.instructions)).toEqual([undefined, 'Mention Leeds.'])

    // without any, the brief has none
    const gen2 = new Gen((b) => article(b.keyword))
    const r2 = runner(gen2)
    start(r2, ['c'])
    await r2.whenIdle()
    expect(gen2.calls[0]?.brief.instructions).toBeUndefined()
  })

  it('briefs each article from the defaults, and passes the project and protected words', async () => {
    const gen = new Gen((b) => article(b.keyword))
    const r = runner(gen)
    r.start({
      items: [{ keyword: 'a' }, { keyword: 'b', audience: 'experts', words: 1500 }],
      defaults: { audience: 'beginners', tone: 'friendly', words: 400 },
      projectId
    })
    await r.whenIdle()
    expect(gen.calls[0]?.brief).toMatchObject({
      keyword: 'a',
      audience: 'beginners',
      tone: 'friendly',
      words: 400
    })
    expect(gen.calls[1]?.brief).toMatchObject({
      keyword: 'b',
      audience: 'experts',
      tone: 'friendly',
      words: 1500
    })
    expect(gen.calls[0]?.opts.projectId).toBe(projectId)
    expect(gen.calls[0]?.opts.protectedPhrases).toEqual(['Acme'])
  })

  it('reports progress as it goes, with the current step', async () => {
    const r = runner(new Gen((b) => article(b.keyword)))
    start(r, ['a', 'b'])
    await r.whenIdle()
    expect(updates[0]?.phase).toBe('running')
    expect(updates.some((u) => u.items[0]?.step === 'Working')).toBe(true)
    expect(updates.at(-1)?.phase).toBe('finished')
  })

  it('flags a weak article but still saves it, and leaves a good one alone', async () => {
    const r = runner(
      new Gen((b) =>
        b.keyword === 'weak topic' ? article(b.keyword, WEAK_ARTICLE) : article(b.keyword)
      )
    )
    start(r, ['herbal tea', 'weak topic'])
    const s = await r.whenIdle()
    expect(s.items[0]?.flags).toEqual([])
    const weak = s.items[1]
    expect(weak?.status).toBe('done')
    expect(weak?.flags.join(' ')).toMatch(/SEO score is/)
    expect(weak?.flags.join(' ')).toMatch(/AI-search score is/)
    expect(weak?.flags.join(' ')).toMatch(/Failed:/)
    expect(weak?.seo).toBeLessThan(FLAG_BELOW)
    expect(lib.listArticles(projectId)).toHaveLength(2)
  })

  it('flags an article that is too short for what was asked', async () => {
    const r = runner(new Gen((b) => article(b.keyword)))
    start(r, ['herbal tea'], { words: 2000 })
    expect((await r.whenIdle()).items[0]?.flags.join(' ')).toMatch(
      /Only \d+ words \(aimed for 2000\)/
    )
  })

  it('flags an article that repeats an earlier one in the same run', async () => {
    const r = runner(new Gen((b) => article(b.keyword)))
    start(r, ['herbal tea', 'green tea'])
    const s = await r.whenIdle()
    expect(s.items[0]?.flags).toEqual([])
    expect(s.items[1]?.flags.join(' ')).toMatch(/Very similar to "herbal tea guide"/)
  })

  it('carries warnings from the writer into the flags', async () => {
    const r = runner(
      new Gen((b) => ({ ...article(b.keyword), warnings: ['The article does not mention: Acme.'] }))
    )
    start(r, ['herbal tea'])
    expect((await r.whenIdle()).items[0]?.flags).toContain('The article does not mention: Acme.')
  })
})

describe('BulkRunner: limits and input', () => {
  it('refuses more than the cap, nothing, or a second run at the same time', async () => {
    const gate = defer()
    const r = runner(new Gen(async (b) => (await gate.promise, article(b.keyword))))
    expect(() =>
      start(
        r,
        Array.from({ length: MAX_BULK + 1 }, (_, i) => `k${i}`)
      )
    ).toThrow(/at most 50/)
    expect(() => start(r, [])).toThrow(/at least one/)
    expect(() => start(r, ['  ', ''])).toThrow(/at least one/)
    start(r, ['a'])
    expect(() => start(r, ['b'])).toThrow(/already in progress/)
    gate.resolve()
    await r.whenIdle()
    expect(() => start(r, ['b'])).not.toThrow() // fine once the first run is over
    await r.whenIdle()
  })

  it('accepts exactly the cap', async () => {
    const r = runner(
      new Gen((b) => article(b.keyword, `# T ${b.keyword}\n\nShort text for ${b.keyword}.`, 0))
    )
    start(
      r,
      Array.from({ length: MAX_BULK }, (_, i) => `keyword number ${i}`)
    )
    const s = await r.whenIdle()
    expect(s.items).toHaveLength(MAX_BULK)
    expect(s.items.every((i) => i.status === 'done')).toBe(true)
  })

  it('stops once the budget for the run is used up', async () => {
    const gen = new Gen((b) => article(b.keyword, GOOD_ARTICLE, 0.02))
    const r = runner(gen)
    start(r, ['a', 'b', 'c'], { maxCostUsd: 0.03 })
    const s = await r.whenIdle()
    expect(s.phase).toBe('stopped')
    expect(s.stopReason).toMatch(/budget/)
    expect(s.items.map((i) => i.status)).toEqual(['done', 'done', 'queued'])
    expect(gen.calls).toHaveLength(2)
  })
})

describe('BulkRunner: pause, resume and cancel', () => {
  it('pauses after the current article and carries on when resumed', async () => {
    const gates = [defer(), defer(), defer()]
    const gen = new Gen(async (b, _o, n) => (await gates[n - 1]?.promise, article(b.keyword)))
    const r = runner(gen)
    start(r, ['a', 'b', 'c'])
    await until(() => gen.calls.length === 1)
    r.pause()
    expect(r.state().phase).toBe('paused')
    gates[0]?.resolve()
    await until(() => r.state().items[0]?.status === 'done')
    await tick()
    expect(gen.calls).toHaveLength(1) // did not start the second one
    expect(r.state().items[1]?.status).toBe('queued')
    expect(r.state().phase).toBe('paused')

    r.resume()
    await until(() => gen.calls.length === 2)
    gates[1]?.resolve()
    gates[2]?.resolve()
    const s = await r.whenIdle()
    expect(s.phase).toBe('finished')
    expect(s.items.every((i) => i.status === 'done')).toBe(true)
  })

  it('cancelling stops the article being written and drops the rest', async () => {
    const gen = new Gen(
      (_b, o) =>
        new Promise((_res, reject) => {
          o.signal?.addEventListener('abort', () => reject(new AiError('cancelled', 'Cancelled.')))
        })
    )
    const r = runner(gen)
    start(r, ['a', 'b', 'c'])
    await until(() => gen.calls.length === 1)
    r.cancel()
    const s = await r.whenIdle()
    expect(s.phase).toBe('finished')
    expect(s.items.map((i) => i.status)).toEqual(['cancelled', 'cancelled', 'cancelled'])
    expect(lib.listArticles(projectId)).toHaveLength(0)
    expect(gen.calls).toHaveLength(1)
  })

  it('can be cancelled while paused', async () => {
    const gate = defer()
    const gen = new Gen(async (b) => (await gate.promise, article(b.keyword)))
    const r = runner(gen)
    start(r, ['a', 'b'])
    await until(() => gen.calls.length === 1)
    r.pause()
    gate.resolve()
    await until(() => r.state().items[0]?.status === 'done')
    r.cancel()
    const s = await r.whenIdle()
    expect(s.items.map((i) => i.status)).toEqual(['done', 'cancelled'])
  })

  it('ignores pause, resume and cancel when nothing is running', () => {
    const r = runner(new Gen((b) => article(b.keyword)))
    expect(() => {
      r.pause()
      r.resume()
      r.cancel()
      r.retryFailed()
    }).not.toThrow()
    expect(r.state().phase).toBe('idle')
  })
})

describe('BulkRunner: when an article fails', () => {
  it('retries a busy service with growing waits, then succeeds', async () => {
    const gen = new Gen((b, _o, n) => {
      if (n <= 2) throw new AiError('overloaded', 'busy', true)
      return article(b.keyword)
    })
    const r = runner(gen)
    start(r, ['a'])
    const s = await r.whenIdle()
    expect(s.items[0]?.status).toBe('done')
    expect(s.items[0]?.retries).toBe(2)
    expect(gen.calls).toHaveLength(3)
    expect(sleeps).toEqual([2000, 8000])
  })

  it('gives up on one article after its retries and goes on with the next', async () => {
    const gen = new Gen((b) => {
      if (b.keyword === 'a') throw new AiError('rate-limit', 'slow down', true)
      return article(b.keyword)
    })
    const r = runner(gen)
    start(r, ['a', 'b'])
    const s = await r.whenIdle()
    expect(s.items.map((i) => i.status)).toEqual(['failed', 'done'])
    expect(s.items[0]?.error).toBe('slow down')
    expect(gen.calls.filter((c) => c.brief.keyword === 'a')).toHaveLength(3) // first try + 2 retries
    expect(s.phase).toBe('finished')
  })

  it('does not retry a request the service rejected', async () => {
    const gen = new Gen((b) => {
      if (b.keyword === 'a') throw new AiError('bad-request', 'nope')
      return article(b.keyword)
    })
    const r = runner(gen)
    start(r, ['a', 'b'])
    await r.whenIdle()
    expect(gen.calls.filter((c) => c.brief.keyword === 'a')).toHaveLength(1)
    expect(sleeps).toEqual([])
  })

  it('an unexpected error fails that article only', async () => {
    const r = runner(
      new Gen((b) => (b.keyword === 'a' ? Promise.reject(new Error('boom')) : article(b.keyword)))
    )
    start(r, ['a', 'b'])
    const s = await r.whenIdle()
    expect(s.items[0]).toMatchObject({ status: 'failed', error: 'boom' })
    expect(s.items[1]?.status).toBe('done')
  })

  it.each(['auth', 'billing', 'spend-limit', 'no-key'] as const)(
    'stops the whole run on "%s" instead of failing every article',
    async (code) => {
      let fixed = false
      const gen = new Gen((b, _o, n) => {
        if (n === 2 && !fixed) throw new AiError(code, `problem: ${code}`)
        return article(b.keyword)
      })
      const r = runner(gen)
      start(r, ['a', 'b', 'c', 'd'])
      const s = await r.whenIdle()
      expect(s.phase).toBe('stopped')
      expect(s.stopReason).toBe(`problem: ${code}`)
      expect(s.items.map((i) => i.status)).toEqual(['done', 'failed', 'queued', 'queued'])
      expect(gen.calls).toHaveLength(2)

      // once the cause is fixed, the rest of the queue carries on
      fixed = true
      r.resume()
      const after = await r.whenIdle()
      expect(after.phase).toBe('finished')
      expect(after.items.map((i) => i.status)).toEqual(['done', 'failed', 'done', 'done'])

      // and the failed one can be tried again
      r.retryFailed()
      const last = await r.whenIdle()
      expect(last.items.every((i) => i.status === 'done')).toBe(true)
      expect(last.items[1]?.error).toBeUndefined()
    }
  )

  it('retryFailed puts only the failed articles back', async () => {
    let fail = true
    const gen = new Gen((b) => {
      if (b.keyword === 'a' && fail) throw new AiError('bad-request', 'nope')
      return article(b.keyword)
    })
    const r = runner(gen)
    start(r, ['a', 'b'])
    await r.whenIdle()
    expect(lib.listArticles(projectId)).toHaveLength(1)
    fail = false
    r.retryFailed()
    const s = await r.whenIdle()
    expect(s.items.map((i) => i.status)).toEqual(['done', 'done'])
    expect(gen.calls.filter((c) => c.brief.keyword === 'b')).toHaveLength(1) // not written twice
    expect(lib.listArticles(projectId)).toHaveLength(2)
  })
})

describe('BulkRunner with the real client and a fake service', () => {
  let fake: FakeAnthropic
  beforeAll(async () => {
    fake = await startFakeAnthropic()
  })
  afterAll(async () => {
    fake.closeAllConnections()
    await fake.close()
  })

  it('writes, checks and saves articles end to end, and the costs add up', async () => {
    fake.requests.length = 0
    const client = new AiClient({
      getApiKey: () => 'sk-test-key-12345',
      settings: () => ({ ...DEFAULT_AI_SETTINGS, monthlyLimitUsd: 0 }),
      usage: new LibraryUsageSink(lib),
      baseURL: fake.url,
      maxRetries: 1
    })
    const r = new BulkRunner({
      generator: new AiTasks(client),
      library: lib,
      protectedFor: () => []
    })
    r.start({
      items: [{ keyword: 'herbal tea' }, { keyword: 'green tea', words: 600 }],
      defaults: { audience: 'beginners', tone: 'friendly', words: 800 },
      projectId
    })
    const s = await r.whenIdle()
    expect(s.phase).toBe('finished')
    expect(s.items.map((i) => i.status)).toEqual(['done', 'done'])
    const saved = lib.listArticles(projectId)
    expect(saved).toHaveLength(2)
    for (const i of s.items) {
      const a = lib.getArticle(i.articleId ?? 0)
      expect(a?.content.startsWith('# ')).toBe(true)
      expect(a?.meta.metaDescription.length).toBeGreaterThan(50)
      expect(typeof i.seo).toBe('number')
    }
    // the first article asked for 800 words, the second for 600: fewer sections, fewer requests
    const perArticle = fake.requests.reduce<Record<string, number>>((m, q) => {
      const kw = /Main keyword: ([^\n]+)/.exec(q.user + q.system)?.[1] ?? '?'
      m[kw] = (m[kw] ?? 0) + 1
      return m
    }, {})
    expect(perArticle['herbal tea']).toBeGreaterThan(perArticle['green tea'] ?? 99)
    // what the runner reports equals what the ledger recorded
    const ledger = lib.aiUsageSummary('2000-01-01T00:00:00.000Z')
    expect(s.costUsd).toBeCloseTo(ledger.costUsd, 6)
  })
})

describe('BulkRunner: paid checks (opt-in)', () => {
  type Req = { text: string; articleId: number; projectId: number }
  const checker = (
    over: {
      plagiarism?: (r: Req) => Promise<{ percentMatched: number; testMode: boolean }>
      detect?: (r: Req) => Promise<{ flaggedPercent: number }>
    } = {}
  ) => {
    const calls = { plagiarism: [] as Req[], detect: [] as Req[] }
    return {
      calls,
      checker: {
        plagiarism: async (r: Req) => {
          calls.plagiarism.push(r)
          return (over.plagiarism ?? (async () => ({ percentMatched: 4, testMode: false })))(r)
        },
        detect: async (r: Req) => {
          calls.detect.push(r)
          return (over.detect ?? (async () => ({ flaggedPercent: 10 })))(r)
        }
      }
    }
  }
  const startPaid = (
    r: BulkRunner,
    keywords: string[],
    paid: { plagiarism?: boolean; detect?: boolean }
  ): void =>
    r.start({
      items: keywords.map((keyword) => ({ keyword })),
      defaults: { audience: '', tone: '', words: 400 },
      projectId,
      paid
    })

  it('runs no paid check unless the run asks for it', async () => {
    const c = checker()
    const r = runner(new Gen((b) => article(b.keyword)))
    r.setPaidChecker(c.checker)
    start(r, ['a tea', 'b tea'])
    const s = await r.whenIdle()
    expect(c.calls.plagiarism).toHaveLength(0)
    expect(c.calls.detect).toHaveLength(0)
    expect(s.paid).toEqual({ plagiarism: false, detect: false })
    expect(s.items[0]?.webMatch).toBeUndefined()
  })

  it('checks each saved article with its readable text and records the numbers', async () => {
    const c = checker({ plagiarism: async () => ({ percentMatched: 7, testMode: false }) })
    const r = runner(new Gen((b) => article(b.keyword)))
    r.setPaidChecker(c.checker)
    startPaid(r, ['a tea', 'b tea'], { plagiarism: true, detect: true })
    const s = await r.whenIdle()
    expect(s.paid).toEqual({ plagiarism: true, detect: true })
    expect(c.calls.plagiarism).toHaveLength(2)
    expect(c.calls.detect).toHaveLength(2)
    const first = c.calls.plagiarism[0] as Req
    expect(first.articleId).toBe(s.items[0]?.articleId)
    expect(first.projectId).toBe(projectId)
    expect(first.text).not.toMatch(/^#/m) // markup is not sent
    expect(s.items.map((i) => i.webMatch)).toEqual([7, 7])
    expect(s.items.map((i) => i.aiFlagged)).toEqual([10, 10])
    expect(
      s.items.every(
        (i) => i.flags.length === 0 || !i.flags.some((f) => /web pages|detector/.test(f))
      )
    ).toBe(true)
  })

  it('flags an article that is found on the web or flagged by the detector', async () => {
    const c = checker({
      plagiarism: async () => ({ percentMatched: 40, testMode: false }),
      detect: async () => ({ flaggedPercent: 80 })
    })
    const r = runner(new Gen((b) => article(b.keyword)))
    r.setPaidChecker(c.checker)
    startPaid(r, ['a tea'], { plagiarism: true, detect: true })
    const s = await r.whenIdle()
    const flags = s.items[0]?.flags.join(' | ') ?? ''
    expect(flags).toMatch(/40% of the text was found on other web pages/)
    expect(flags).toMatch(/AI detector flags 80%.*guide only/)
  })

  it('does not count a test-mode plagiarism check as a result', async () => {
    const c = checker({ plagiarism: async () => ({ percentMatched: 100, testMode: true }) })
    const r = runner(new Gen((b) => article(b.keyword)))
    r.setPaidChecker(c.checker)
    startPaid(r, ['a tea'], { plagiarism: true })
    const s = await r.whenIdle()
    expect(s.items[0]?.webMatch).toBeUndefined()
    expect(s.items[0]?.flags.join(' ')).toMatch(/test mode/)
  })

  it('keeps the article when a paid check fails, and does not retry it', async () => {
    let n = 0
    const c = checker({
      plagiarism: async () => {
        n++
        throw new CheckError('server', 'Copyscape had a problem on its side (500).')
      }
    })
    const r = runner(new Gen((b) => article(b.keyword)))
    r.setPaidChecker(c.checker)
    startPaid(r, ['a tea', 'b tea'], { plagiarism: true })
    const s = await r.whenIdle()
    expect(s.items.map((i) => i.status)).toEqual(['done', 'done'])
    expect(lib.listArticles(projectId)).toHaveLength(2)
    expect(n).toBe(2) // once per article, never retried
    expect(s.items[0]?.flags.join(' ')).toMatch(/Plagiarism check failed: .*problem on its side/)
  })

  it('stops using a paid check for the rest of the run after a key or credit problem', async () => {
    let n = 0
    const c = checker({
      plagiarism: async () => {
        n++
        throw new CheckError('credits', 'Copyscape says you are out of credits.')
      }
    })
    const r = runner(new Gen((b) => article(b.keyword)))
    r.setPaidChecker(c.checker)
    startPaid(r, ['a', 'b', 'c'], { plagiarism: true, detect: true })
    const s = await r.whenIdle()
    expect(n).toBe(1) // not charged or attempted again for b and c
    expect(s.items.map((i) => i.status)).toEqual(['done', 'done', 'done'])
    expect(s.items[0]?.flags.join(' ')).toMatch(/out of credits/)
    expect(c.calls.detect).toHaveLength(3) // the other check is unaffected
  })

  it('refuses a paid run when no checker is available', () => {
    const r = runner(new Gen((b) => article(b.keyword)))
    expect(() => startPaid(r, ['a'], { plagiarism: true })).toThrow(/not available/)
  })
})
