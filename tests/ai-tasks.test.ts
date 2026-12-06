import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startFakeAnthropic, type FakeAnthropic } from '../scripts/fakeAnthropic.mjs'
import { assembleArticle, fixSectionHeading, stripLeadingHeading } from '../src/core/ai/assemble'
import { MAX_BULK, parseBulkInput } from '../src/core/ai/bulkInput'
import { sectionsForWords } from '../src/core/ai/estimate'
import type { PromptSpec } from '../src/core/ai/prompts'
import { runSeoCheck } from '../src/core/seo/seoCheck'
import { AiClient, monthStartIso, type AiRunner, type RunResult } from '../src/main/ai/client'
import { AiError } from '../src/main/ai/errors'
import { DEFAULT_AI_SETTINGS } from '../src/main/ai/settings'
import { AiTasks } from '../src/main/ai/tasks'
import { LibraryUsageSink } from '../src/main/ai/usage'
import { Library } from '../src/main/db/library'
import { validate } from '@core/spintax'

/** A stand-in for the client: answers come from a function, and every request is kept. */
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

const rejects = async (p: Promise<unknown>): Promise<AiError> => {
  const e = await p.then(
    () => null,
    (x: unknown) => x
  )
  expect(e).toBeInstanceOf(AiError)
  return e as AiError
}

describe('contextual synonyms', () => {
  it('returns the suggestions without the original word', async () => {
    const t = new AiTasks(new Scripted(() => '{"synonyms":["quick","swift","Fast"]}'))
    const r = await t.contextualSynonyms({ sentence: 'A quick fox.', word: 'quick' })
    expect(r.synonyms).toEqual(['swift', 'Fast'])
    expect(r.costUsd).toBeCloseTo(0.01)
  })

  it('asks again once when the reply cannot be read, and pays for both', async () => {
    const runner = new Scripted((_s, n) =>
      n === 1 ? 'Sure! Here are some ideas' : '{"synonyms":["swift"]}'
    )
    const r = await new AiTasks(runner).contextualSynonyms({
      sentence: 'A quick fox.',
      word: 'quick'
    })
    expect(r.synonyms).toEqual(['swift'])
    expect(runner.calls).toHaveLength(2)
    expect(runner.calls[1]?.user).toContain('could not be used')
    expect(r.costUsd).toBeCloseTo(0.02)
  })

  it('gives up after the second unreadable reply', async () => {
    const runner = new Scripted(() => 'no json')
    const e = await rejects(
      new AiTasks(runner).contextualSynonyms({ sentence: 'A quick fox.', word: 'quick' })
    )
    expect(e.code).toBe('bad-reply')
    expect(runner.calls).toHaveLength(2)
  })

  it('does not hide other errors behind a retry', async () => {
    const runner = new Scripted(() => new AiError('auth', 'bad key'))
    expect(
      (await rejects(new AiTasks(runner).contextualSynonyms({ sentence: 'x', word: 'x' }))).code
    ).toBe('auth')
    expect(runner.calls).toHaveLength(1)
  })
})

describe('editing a selection', () => {
  const text = 'AcmeCorp makes herbal tea for people who like quiet mornings and a good book.'

  it('returns the rewrite, checked', async () => {
    const t = new AiTasks(
      new Scripted(
        () =>
          '<result>AcmeCorp brews herbal tea for anyone who enjoys calm mornings with a good book.</result>'
      )
    )
    const r = await t.editSelection(
      { text, action: 'paraphrase' },
      { protectedPhrases: ['AcmeCorp'] }
    )
    expect(r.result).toContain('AcmeCorp brews')
    expect(r.original).toBe(text)
    expect(r.warnings).toEqual([])
  })

  it('sends the plain wording when the selection already has spins', async () => {
    const runner = new Scripted(() => '<result>The swift fox.</result>')
    await new AiTasks(runner).editSelection({ text: 'The {quick|fast} fox.', action: 'paraphrase' })
    expect(runner.calls[0]?.user).toBe('<text>\nThe quick fox.\n</text>')
  })

  it('retries when a protected word was dropped, and tells the model why', async () => {
    const runner = new Scripted((_s, n) =>
      n === 1
        ? '<result>A company brews herbal tea for calm mornings and good books.</result>'
        : '<result>AcmeCorp brews herbal tea for calm mornings and good books.</result>'
    )
    const r = await new AiTasks(runner).editSelection(
      { text, action: 'paraphrase' },
      { protectedPhrases: ['AcmeCorp'] }
    )
    expect(r.result).toContain('AcmeCorp')
    expect(runner.calls).toHaveLength(2)
    expect(runner.calls[1]?.user).toContain('rejected')
    expect(runner.calls[1]?.user).toContain('AcmeCorp')
    expect(r.costUsd).toBeCloseTo(0.02)
  })

  it('refuses to hand back a rewrite that still breaks the rules', async () => {
    const runner = new Scripted(() => '<result>A company brews tea.</result>')
    const e = await rejects(
      new AiTasks(runner).editSelection(
        { text, action: 'paraphrase' },
        { protectedPhrases: ['AcmeCorp'] }
      )
    )
    expect(e.code).toBe('bad-reply')
    expect(e.message).toContain('AcmeCorp')
    expect(runner.calls).toHaveLength(2)
  })

  it('treats an unchanged text as a failure to retry', async () => {
    const runner = new Scripted((_s, n) =>
      n === 1
        ? `<result>${text}</result>`
        : '<result>AcmeCorp brews herbal tea for calm mornings with a good book.</result>'
    )
    const r = await new AiTasks(runner).editSelection({ text, action: 'paraphrase' })
    expect(r.result).not.toBe(text)
    expect(runner.calls).toHaveLength(2)
  })

  it('warns, but still returns, when the length is off', async () => {
    const r = await new AiTasks(
      new Scripted(() => `<result>${text.replace('makes', 'brews')}</result>`)
    ).editSelection({ text, action: 'shorten' })
    expect(r.warnings[0]).toMatch(/length changed/)
  })
})

describe('spinning a whole text with AI', () => {
  const filler = (n: number): string => Array.from({ length: n }, (_, i) => `word${i}`).join(' ')
  const long = `The quick fox ran. ${filler(600)}.\n\nThe big dog slept. ${filler(600)}.`
  const answer = (spec: PromptSpec): string => {
    if (spec.user.includes('quick'))
      return '{"spins":[{"original":"quick","alternatives":["fast"]}]}'
    if (spec.user.includes('big')) return '{"spins":[{"original":"big","alternatives":["large"]}]}'
    return '{"spins":[]}'
  }

  it('sends long texts in pieces and puts each suggestion back in its own piece', async () => {
    const runner = new Scripted(answer)
    const progress: string[] = []
    const r = await new AiTasks(runner).spinText(
      { text: long, strength: 'medium' },
      { onProgress: (d, t) => progress.push(`${d}/${t}`) }
    )
    expect(r.chunks).toBe(2)
    expect(runner.calls).toHaveLength(2)
    expect(r.plan.spins.map((s) => long.slice(s.start, s.end))).toEqual(['quick', 'big'])
    expect(r.plan.spins[0]?.start).toBeLessThan(long.indexOf('\n\n'))
    expect(r.plan.spins[1]?.start).toBeGreaterThan(long.indexOf('\n\n'))
    expect(progress).toEqual(['0/2', '1/2', '2/2'])
  })

  it('a piece that stays unreadable only loses that piece', async () => {
    const r = await new AiTasks(
      new Scripted((s) => (s.user.includes('big') ? 'garbage' : answer(s)))
    ).spinText({ text: long, strength: 'light' })
    expect(r.failedChunks).toBe(1)
    expect(r.plan.spins).toHaveLength(1)
  })

  it('stops the whole job for a problem every piece would hit', async () => {
    const e = await rejects(
      new AiTasks(
        new Scripted((s) => (s.user.includes('big') ? new AiError('auth', 'no') : answer(s)))
      ).spinText({ text: long, strength: 'light' })
    )
    expect(e.code).toBe('auth')
  })

  it('keeps protected words out of the plan', async () => {
    const r = await new AiTasks(
      new Scripted(() => '{"spins":[{"original":"quick fox","alternatives":["speedy animal"]}]}')
    ).spinText({ text: 'The quick fox ran.', strength: 'light' }, { protectedPhrases: ['fox'] })
    expect(r.plan.spins).toEqual([])
    expect(r.plan.skipped[0]?.reason).toBe('protected')
  })
})

describe('drafting parts of an article', () => {
  const brief = { keyword: 'herbal tea', secondary: [], audience: '', tone: '', words: 600 }
  const outline = [{ heading: 'What Is Herbal Tea?', points: [] }]

  it('forces the approved heading on a section', async () => {
    const t = new AiTasks(new Scripted(() => '## A Different Heading\n\nBody text here.'))
    const r = await t.draftPart({
      brief,
      title: 'T',
      outline,
      part: { kind: 'section', index: 0 },
      written: ''
    })
    expect(r.text).toBe('## What Is Herbal Tea?\n\nBody text here.')
  })

  it('adds the heading when the model left it out, and removes one from an intro', async () => {
    const t = new AiTasks(
      new Scripted((s) =>
        s.user.includes('opening') ? '# Title\n\nIntro text.' : 'Body text only.'
      )
    )
    expect(
      (await t.draftPart({ brief, title: 'T', outline, part: { kind: 'intro' }, written: '' })).text
    ).toBe('Intro text.')
    expect(
      (
        await t.draftPart({
          brief,
          title: 'T',
          outline,
          part: { kind: 'section', index: 0 },
          written: ''
        })
      ).text
    ).toBe('## What Is Herbal Tea?\n\nBody text only.')
  })

  it('rejects an empty draft', async () => {
    const e = await rejects(
      new AiTasks(new Scripted(() => '   ')).draftPart({
        brief,
        title: 'T',
        outline,
        part: { kind: 'intro' },
        written: ''
      })
    )
    expect(e.code).toBe('bad-reply')
  })
})

describe('assembling an article', () => {
  it('builds Markdown the SEO checks can read', () => {
    const md = assembleArticle({
      title: '## My Title',
      intro: 'Intro.',
      sections: ['## One\n\nText.', '', '## Two\n\nMore.'],
      faq: [{ question: 'Why?', answer: 'Because.' }]
    })
    expect(md).toBe(
      '# My Title\n\nIntro.\n\n## One\n\nText.\n\n## Two\n\nMore.\n\n## FAQ\n\n### Why?\n\nBecause.\n'
    )
    expect(assembleArticle({ title: 'T', intro: 'I', sections: [], faq: [] })).toBe('# T\n\nI\n')
  })

  it('fixes headings', () => {
    expect(fixSectionHeading('### Odd\n\nBody', 'Right')).toBe('## Right\n\nBody')
    expect(fixSectionHeading('Body only', 'Right')).toBe('## Right\n\nBody only')
    expect(fixSectionHeading('', 'Right')).toBe('## Right\n\n')
    expect(stripLeadingHeading('## H\n\nText')).toBe('Text')
    expect(stripLeadingHeading('Text')).toBe('Text')
  })
})

describe('reading a keyword list', () => {
  it('takes one keyword per line, tidying bullets and numbers', () => {
    const r = parseBulkInput('herbal tea\n- green tea\n2. black  tea\n\n   \n* Herbal Tea\n')
    expect(r.items.map((i) => i.keyword)).toEqual(['herbal tea', 'green tea', 'black tea'])
    expect(r.ignored).toEqual({ blank: 2, duplicate: 1 })
  })

  it('reads a CSV with a header, per-row options and a BOM', () => {
    const r = parseBulkInput(
      '﻿Keyword,Audience,Tone,Words\nherbal tea,beginners,friendly,800\ngreen tea,,,50\nblack tea,experts,formal,1500\n'
    )
    expect(r.items).toEqual([
      { keyword: 'herbal tea', audience: 'beginners', tone: 'friendly', words: 800 },
      { keyword: 'green tea', audience: undefined, tone: undefined, words: undefined }, // 50 is out of range
      { keyword: 'black tea', audience: 'experts', tone: 'formal', words: 1500 }
    ])
    expect(r.columns).toEqual(['keyword', 'audience', 'tone', 'words'])
  })

  it('reads semicolon CSV files and a plural header', () => {
    expect(parseBulkInput('keywords;tone\na b;calm\nc d;bold').items.map((i) => i.keyword)).toEqual(
      ['a b', 'c d']
    )
  })

  it('cuts the list at the limit and says how many were left out', () => {
    const r = parseBulkInput(
      Array.from({ length: MAX_BULK + 10 }, (_, i) => `keyword ${i}`).join('\n')
    )
    expect(r.items).toHaveLength(MAX_BULK)
    expect(r.overCap).toBe(10)
    expect(MAX_BULK).toBe(50)
  })

  it('handles empty input', () => {
    expect(parseBulkInput('').items).toEqual([])
    expect(parseBulkInput('\n\n').ignored.blank).toBeGreaterThan(0)
  })
})

describe('writing a whole article (real client, fake service)', () => {
  let fake: FakeAnthropic
  let lib: Library
  let client: AiClient

  beforeAll(async () => {
    fake = await startFakeAnthropic()
  })
  afterAll(async () => {
    fake.closeAllConnections()
    await fake.close()
  })
  beforeEach(() => {
    fake.requests.length = 0
    lib = new Library(':memory:')
    client = new AiClient({
      getApiKey: () => 'sk-test-key-12345',
      settings: () => ({ ...DEFAULT_AI_SETTINGS, monthlyLimitUsd: 0 }),
      usage: new LibraryUsageSink(lib),
      baseURL: fake.url,
      maxRetries: 1
    })
  })

  const brief = {
    keyword: 'herbal tea',
    secondary: [],
    audience: 'beginners',
    tone: 'friendly',
    words: 800
  }

  it('goes from a keyword to a finished article, one request per step', async () => {
    const steps: string[] = []
    const a = await new AiTasks(client).generateArticle(
      { brief, onStep: (s) => steps.push(s) },
      { projectId: 3 }
    )
    const parts = sectionsForWords(800)
    expect(fake.requests.map((r) => r.task)).toEqual([
      'titles',
      'outline',
      'draft',
      ...Array<string>(parts).fill('draft'),
      'meta'
    ])
    expect(a.markdown.startsWith(`# ${a.title}`)).toBe(true)
    expect(a.markdown).toContain('## What Is Herbal Tea?')
    expect(a.markdown.match(/^### /gm)).toHaveLength(3) // the FAQ questions
    expect(a.markdown).toContain('## FAQ')
    expect(a.metaTitle.length).toBeLessThanOrEqual(60)
    expect(a.words).toBeGreaterThan(100)
    expect(steps[0]).toBe('Choosing a title')
    expect(steps).toContain(`Writing section ${parts} of ${parts}`)
    // every request was recorded against the project, and the totals agree
    const summary = lib.aiUsageSummary(monthStartIso())
    expect(summary.calls).toBe(fake.requests.length)
    expect(summary.byProject).toHaveLength(1)
    expect(summary.byProject[0]?.projectId).toBe(3)
    expect(a.costUsd).toBeCloseTo(summary.costUsd, 8)
  })

  it('reuses one shared prompt block for every part, so it can be cached', async () => {
    await new AiTasks(client).generateArticle({ brief, title: 'My Chosen Title' })
    const drafts = fake.requests.filter((r) => r.task === 'draft')
    expect(drafts.length).toBeGreaterThan(3)
    const first = JSON.stringify(drafts[0]?.body.system)
    for (const d of drafts) expect(JSON.stringify(d.body.system)).toBe(first)
    expect(drafts[0]?.body.system[0].cache_control).toEqual({ type: 'ephemeral' })
    // later parts are told what is already written; the first is not
    expect(drafts[0]?.user).not.toContain('ALREADY WRITTEN')
    expect(drafts[2]?.user).toContain('ALREADY WRITTEN')
    // a title that was given is not asked for again
    expect(fake.requests.some((r) => r.task === 'titles')).toBe(false)
  })

  it('produces something the SEO check can read', async () => {
    const a = await new AiTasks(client).generateArticle({ brief }, {})
    const seo = runSeoCheck(a.markdown, {
      keywords: { main: 'herbal tea', secondary: [] },
      meta: {
        metaTitle: a.metaTitle,
        metaDescription: a.metaDescription,
        author: '',
        datePublished: '',
        dateModified: ''
      }
    })
    expect(seo.items.find((i) => i.id === 'title-present')?.status).toBe('pass')
    expect(seo.items.find((i) => i.id === 'heading-order')?.status).toBe('pass')
    expect(seo.items.find((i) => i.id === 'kw-intro')?.status).toBe('pass')
  })

  it('warns when a protected word is missing from the finished article', async () => {
    const a = await new AiTasks(client).generateArticle(
      { brief },
      { protectedPhrases: ['AcmeCorp'] }
    )
    expect(a.warnings[0]).toContain('AcmeCorp')
  })

  it('researches keywords and reviews an article', async () => {
    const t = new AiTasks(client)
    const r = await t.researchKeywords({ seed: 'herbal tea', existing: ['x'] })
    expect(r.groups[0]?.keywords).toContain('what is herbal tea')
    expect(r.questions.length).toBeGreaterThan(0)
    expect(fake.requests.at(-1)?.system).toContain('Do not repeat these keywords')
    const rev = await t.reviewForAiSearch({
      article: '# T\n\nTea is a drink. It is nice.',
      keyword: 'tea'
    })
    expect(rev.findings[0]?.excerpt).toBe('Tea is a drink.')
    expect(rev.gaps).toEqual(['Costs', 'Common mistakes'])
  })

  it('spins an article for real: suggestions in, valid spintax out', async () => {
    const text = 'The quick fox helps the old farmer. The farmer is happy.'
    const r = await new AiTasks(client).spinText({ text, strength: 'medium' })
    expect(r.plan.spins.length).toBeGreaterThan(1)
    const { applyPlan } = await import('../src/core/ai/spinPlan')
    const out = applyPlan(text, r.plan)
    expect(validate(out)).toEqual([])
    expect(out).toContain('{quick|')
  })
})
