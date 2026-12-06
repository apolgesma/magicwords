import { describe, expect, it } from 'vitest'
import {
  analyzeKeywords,
  countKeyword,
  keywordForms,
  keywordSurvival
} from '../src/core/seo/keywords'
import { runSeoCheck } from '../src/core/seo/seoCheck'
import { runGeoCheck } from '../src/core/seo/geoCheck'
import { articleSchema, extractFaq, faqSchema, toJsonLdScript } from '../src/core/seo/schema'
import { buildReport, isIsoDate, EMPTY_META, type CheckReport } from '../src/core/seo/types'
import { parseStructure } from '../src/core/text/markdown'

const filler = (n: number, tag = 'foo'): string =>
  Array.from({ length: n }, (_, i) => `${tag}${i}`).join(' ')
const item = (r: CheckReport, id: string) => r.items.find((i) => i.id === id)
const meta = (o: Partial<typeof EMPTY_META> = {}) => ({ ...EMPTY_META, ...o })
const kw = (main: string, secondary: string[] = []) => ({ main, secondary })

describe('keywords', () => {
  it('matches whole words, case-insensitively, and simple plurals', () => {
    expect(countKeyword('Red widget and red widgets. Redwidget? RED WIDGET', 'red widget')).toBe(3)
    expect(keywordForms('city')).toContain('cities')
    expect(countKeyword('Two cities and a city', 'city')).toBe(2)
  })

  it('reports count, density and placement', () => {
    const text = `# Herbal tea guide\n\nHerbal tea is a drink made with herbs. ${filler(120)}\n\n## Why herbal tea?\n\n${filler(500, 'bar')}\n\nFinally, enjoy herbal tea.`
    const [k] = analyzeKeywords(text, kw('herbal tea'))
    expect(k?.count).toBe(4)
    expect(k?.placement).toMatchObject({
      title: true,
      firstParagraph: true,
      first100Words: true,
      headings: 1,
      lastParagraph: true
    })
    expect(k?.ranges).toHaveLength(4)
    expect(k?.status).toBe('ok')
  })

  it('flags missing, low and stuffed keywords', () => {
    const body = filler(300)
    expect(analyzeKeywords(body, kw('tea'))[0]?.status).toBe('missing')
    expect(analyzeKeywords(`${body} tea`, kw('tea'))[0]?.status).toBe('low')
    expect(analyzeKeywords(`${body} ${'tea '.repeat(20)}`, kw('tea'))[0]?.status).toBe('high')
    expect(analyzeKeywords(`${body} ${'tea '.repeat(20)}`, kw('tea'))[0]?.message).toMatch(
      /stuffing/
    )
  })

  it('does not call a short text "low"', () => {
    expect(analyzeKeywords(`${filler(50)} tea`, kw('tea'))[0]?.status).toBe('ok')
  })

  it('analyses secondary keywords once each, ignoring blanks and the main keyword', () => {
    const r = analyzeKeywords('tea and coffee', kw('tea', ['coffee', 'Coffee', '', 'tea']))
    expect(r.map((k) => [k.keyword, k.role])).toEqual([
      ['tea', 'main'],
      ['coffee', 'secondary']
    ])
  })

  it('checks the meta title and description', () => {
    const [k] = analyzeKeywords('# T\n\ntext', kw('tea'), {
      metaTitle: 'Best tea',
      metaDescription: 'Coffee'
    })
    expect(k?.placement.metaTitle).toBe(true)
    expect(k?.placement.metaDescription).toBe(false)
    expect(analyzeKeywords('x', kw('tea'))[0]?.placement.metaTitle).toBeNull()
  })

  it('reports how many spun versions keep a keyword', () => {
    const r = keywordSurvival(
      'Buy {red widgets|blue things} {now|today}',
      ['red widgets', 'now'],
      400,
      1
    )
    expect(r[0]?.percent).toBeGreaterThan(35)
    expect(r[0]?.percent).toBeLessThan(65)
    expect(keywordSurvival('plain red widgets', ['red widgets'])[0]?.percent).toBe(100)
    expect(keywordSurvival('x', [])).toEqual([])
  })
})

describe('SEO check: title and description', () => {
  const t = (len: number): string => `# ${'a'.repeat(len)}\n\ntext`
  it('requires a title', () => {
    expect(item(runSeoCheck('no title here'), 'title-present')?.status).toBe('fail')
    expect(item(runSeoCheck('# Hello'), 'title-present')?.status).toBe('pass')
  })

  it.each([
    [20, 'warn'],
    [45, 'pass'],
    [65, 'warn'],
    [85, 'fail']
  ] as const)('title of %i characters is %s', (len, status) => {
    expect(item(runSeoCheck(t(len)), 'title-length')?.status).toBe(status)
  })

  it('uses the title tag instead of the H1 when one is given', () => {
    const r = runSeoCheck(t(100), { meta: meta({ metaTitle: 'x'.repeat(45) }) })
    expect(item(r, 'title-length')?.status).toBe('pass')
    expect(item(r, 'title-length')?.detail).toMatch(/Title tag/)
  })

  it('flags more than one H1', () => {
    const r = runSeoCheck('# One\n\ntext\n\n# Two')
    expect(item(r, 'title-single')?.status).toBe('warn')
    expect(item(r, 'title-single')?.at).toHaveLength(1)
  })

  it('checks the main keyword in the title', () => {
    expect(
      item(runSeoCheck('# Best herbal tea', { keywords: kw('herbal tea') }), 'title-keyword')
        ?.status
    ).toBe('pass')
    expect(
      item(runSeoCheck('# Best coffee', { keywords: kw('herbal tea') }), 'title-keyword')?.status
    ).toBe('warn')
    expect(item(runSeoCheck('# Best coffee'), 'title-keyword')?.status).toBe('info')
  })

  it('warns when the H1 and the title tag differ', () => {
    const r = runSeoCheck('# Brewing herbal tea at home', {
      meta: meta({ metaTitle: 'Top ten car insurance deals' })
    })
    expect(item(r, 'h1-matches-title')?.status).toBe('warn')
    const ok = runSeoCheck('# Brewing herbal tea at home', {
      meta: meta({ metaTitle: 'Brewing herbal tea' })
    })
    expect(item(ok, 'h1-matches-title')?.status).toBe('pass')
  })

  it.each([
    [0, 'fail'],
    [100, 'fail'],
    [130, 'warn'],
    [150, 'pass'],
    [170, 'warn'],
    [200, 'fail']
  ] as const)('meta description of %i characters is %s', (len, status) => {
    const r = runSeoCheck('# T', { meta: meta({ metaDescription: 'd'.repeat(len) }) })
    expect(item(r, 'meta-description')?.status).toBe(status)
  })

  it('checks the keyword in the description', () => {
    const r = runSeoCheck('# T', {
      keywords: kw('tea'),
      meta: meta({ metaDescription: 'Great coffee. '.repeat(10) })
    })
    expect(item(r, 'meta-keyword')?.status).toBe('warn')
  })
})

describe('SEO check: structure and content', () => {
  it('flags skipped heading levels and says where', () => {
    const text = '# T\n\nintro\n\n### Deep'
    const r = runSeoCheck(text)
    const h = item(r, 'heading-order')
    expect(h?.status).toBe('fail')
    expect(text.slice(h?.at?.[0]?.from, h?.at?.[0]?.to)).toBe('### Deep')
    expect(item(runSeoCheck('# T\n\n## A\n\n### B\n\n## C'), 'heading-order')?.status).toBe('pass')
    expect(item(runSeoCheck('## starts at two'), 'heading-order')?.status).toBe('fail')
  })

  it('scores keyword density', () => {
    const base = `# T\n\n${filler(300)}`
    expect(
      item(runSeoCheck(`${base} tea tea tea tea`, { keywords: kw('tea') }), 'kw-density')?.status
    ).toBe('pass')
    expect(item(runSeoCheck(base, { keywords: kw('tea') }), 'kw-density')?.status).toBe('fail')
    const stuffed = runSeoCheck(`${base} ${'tea '.repeat(30)}`, { keywords: kw('tea') })
    expect(item(stuffed, 'kw-density')?.status).toBe('fail')
    expect(item(stuffed, 'kw-density')?.at?.length).toBeGreaterThan(5)
  })

  it('checks secondary keywords', () => {
    const r = runSeoCheck('# T\n\ntea and coffee', { keywords: kw('tea', ['coffee', 'cocoa']) })
    expect(item(r, 'kw-secondary')?.status).toBe('warn')
    expect(item(r, 'kw-secondary')?.detail).toMatch(/cocoa/)
  })

  it('rates article length', () => {
    expect(item(runSeoCheck(`# T\n\n${filler(100)}`), 'length')?.status).toBe('fail')
    expect(item(runSeoCheck(`# T\n\n${filler(400)}`), 'length')?.status).toBe('warn')
    expect(item(runSeoCheck(`# T\n\n${filler(700)}`), 'length')?.status).toBe('pass')
  })

  it('finds long sentences and long paragraphs', () => {
    const long = `Alpha ${Array.from({ length: 39 }, (_, i) => `word${i}`).join(' ')}.`
    const text = `# T\n\n${[long, long, long, long, long, 'Short one.'].join(' ')}\n\n${[long, long, long, long, long].join(' ')}\n\nA short paragraph here. Another short sentence.`
    const r = runSeoCheck(text)
    expect(item(r, 'sentence-length')?.status).toBe('fail')
    expect(item(r, 'sentence-length')?.at?.length).toBeGreaterThan(0)
    expect(item(r, 'paragraph-length')?.status).not.toBe('pass')
  })

  it('checks images for alt text and links', () => {
    const noAlt = runSeoCheck(`# T\n\n${filler(200)} ![](a.png)`)
    expect(item(noAlt, 'image-alt')?.status).toBe('fail')
    const ok = runSeoCheck(`# T\n\n${filler(200)} ![a cat](a.png) [home](https://x.com)`)
    expect(item(ok, 'image-alt')?.status).toBe('pass')
    expect(item(ok, 'links')?.status).toBe('pass')
    expect(item(noAlt, 'links')?.status).toBe('warn')
  })

  it('finds leftover placeholders but not real links', () => {
    const bad = runSeoCheck('# T\n\nSee [insert link here] and TODO and lorem ipsum.')
    expect(item(bad, 'placeholders')?.status).toBe('fail')
    expect(item(bad, 'placeholders')?.at).toHaveLength(3)
    expect(item(runSeoCheck('# T\n\nSee [the docs](https://x.com).'), 'placeholders')?.status).toBe(
      'pass'
    )
  })

  it('builds a 0-100 score and never throws on odd input', () => {
    for (const text of ['', '   ', '\n\n\n', '#', '# ', '|', '```', '![](', '[](', '{{{']) {
      const r = runSeoCheck(text)
      expect(r.score).toBeGreaterThanOrEqual(0)
      expect(r.score).toBeLessThanOrEqual(100)
    }
    const good = runSeoCheck(`# ${'Great title '.repeat(3)}`.trim())
    expect(good.counts.pass + good.counts.warn + good.counts.fail + good.counts.info).toBe(
      good.items.length
    )
  })

  it('gives every failed or warned item a fix', () => {
    const r = runSeoCheck('no title, no anything. ' + filler(50))
    for (const i of r.items.filter((x) => x.status === 'fail' || x.status === 'warn')) {
      expect(i.fix, i.id).toBeTruthy()
    }
  })
})

describe('buildReport', () => {
  it('weights items and ignores info', () => {
    const r = buildReport([
      { id: 'a', label: '', status: 'pass', detail: '', weight: 2 },
      { id: 'b', label: '', status: 'warn', detail: '' },
      { id: 'c', label: '', status: 'fail', detail: '' },
      { id: 'd', label: '', status: 'info', detail: '' }
    ])
    expect(r.score).toBe(63) // (2 + 0.5 + 0) / 4
    expect(r.counts).toEqual({ pass: 1, warn: 1, fail: 1, info: 1 })
    expect(buildReport([]).score).toBe(0)
  })
})

describe('AI-search check', () => {
  it('wants a direct opening, not filler', () => {
    const good = runGeoCheck(
      '# Herbal tea\n\nHerbal tea is a caffeine-free drink made by steeping dried herbs in hot water. It takes about five minutes to brew a cup at home with fresh boiling water.',
      { keywords: kw('herbal tea') }
    )
    expect(item(good, 'intro')?.status).toBe('pass')
    const filler1 = runGeoCheck(
      "# Herbal tea\n\nIn today's fast-paced world, many people are looking for ways to relax and unwind after a long day at work.",
      { keywords: kw('herbal tea') }
    )
    expect(item(filler1, 'intro')?.status).toBe('fail')
    expect(item(runGeoCheck('# Only a title'), 'intro')?.status).toBe('fail')
  })

  it('counts question headings', () => {
    const q = runGeoCheck(
      '# T\n\nintro\n\n## What is tea?\n\na\n\n## How do you brew it?\n\nb\n\n## Why drink it\n\nc'
    )
    expect(item(q, 'question-headings')?.status).toBe('pass')
    const none = runGeoCheck('# T\n\nintro\n\n## Brewing\n\na\n\n## Storage\n\nb')
    expect(item(none, 'question-headings')?.status).toBe('warn')
  })

  it('finds an FAQ and extracts pairs', () => {
    const doc =
      '# T\n\nintro\n\n## FAQ\n\n### Is it safe?\n\nYes, for most people.\n\n### Does it have caffeine?\n\nNo.\n\n### How long to steep?\n\nFive minutes.\n\n### Can I reuse leaves?\n\nOnce.'
    expect(item(runGeoCheck(doc), 'faq')?.status).toBe('pass')
    const { pairs, hasFaqHeading } = extractFaq(parseStructure(doc))
    expect(pairs).toHaveLength(4)
    expect(pairs[0]).toEqual({ question: 'Is it safe?', answer: 'Yes, for most people.' })
    expect(hasFaqHeading).toBe(true)
    expect(item(runGeoCheck('# T\n\nintro'), 'faq')?.status).toBe('warn')
  })

  it('with an FAQ section, question headings elsewhere are not part of the FAQ', () => {
    const doc =
      '# T\n\nintro\n\n## What is tea?\n\nA drink.\n\n## FAQ\n\n### Is it safe?\n\nYes.\n\n### Is it cheap?\n\nVery.'
    expect(extractFaq(parseStructure(doc)).pairs.map((p) => p.question)).toEqual([
      'Is it safe?',
      'Is it cheap?'
    ])
  })

  it('without an FAQ section, every question heading with an answer counts', () => {
    const doc =
      '# T\n\n## What is tea?\n\nA drink.\n\n## How is it made?\n\nBy steeping.\n\n## Storage\n\nDry place.'
    const r = extractFaq(parseStructure(doc))
    expect(r.hasFaqHeading).toBe(false)
    expect(r.pairs.map((p) => p.question)).toEqual(['What is tea?', 'How is it made?'])
  })

  it('reads questions written as plain paragraphs inside an FAQ section', () => {
    const doc = '# T\n\n## FAQ\n\nIs it safe?\n\nYes.\n\nIs it cheap?\n\nVery.'
    expect(extractFaq(parseStructure(doc)).pairs.map((p) => p.question)).toEqual([
      'Is it safe?',
      'Is it cheap?'
    ])
  })

  it('finds definitions', () => {
    expect(item(runGeoCheck('# T\n\nTea is a drink made from leaves.'), 'definition')?.status).toBe(
      'pass'
    )
    expect(
      item(
        runGeoCheck('# T\n\n## What is tea?\n\nA drink from leaves steeped in water.'),
        'definition'
      )?.status
    ).toBe('pass')
    expect(
      item(runGeoCheck('# T\n\nWe love brewing in the morning sun.'), 'definition')?.status
    ).toBe('warn')
  })

  it('wants a list or table', () => {
    expect(item(runGeoCheck('# T\n\n- a\n- b\n- c'), 'lists-tables')?.status).toBe('pass')
    expect(
      item(runGeoCheck('# T\n\n| a | b |\n|---|---|\n| 1 | 2 |'), 'lists-tables')?.status
    ).toBe('pass')
    expect(item(runGeoCheck('# T\n\n- a\n- b'), 'lists-tables')?.status).toBe('warn')
  })

  it('wants statistics to name a source', () => {
    const bare = runGeoCheck('# T\n\nAbout 40% of people drink tea daily.')
    expect(item(bare, 'stats')?.status).toBe('fail')
    expect(item(bare, 'stats')?.at).toHaveLength(1)
    const sourced = runGeoCheck('# T\n\nAccording to a 2024 survey, 40% of people drink tea daily.')
    expect(item(sourced, 'stats')?.status).toBe('pass')
    const linked = runGeoCheck(
      '# T\n\nAbout 40% of people drink tea daily ([source](https://x.com)).'
    )
    expect(item(linked, 'stats')?.status).toBe('pass')
    expect(item(runGeoCheck('# T\n\nNo numbers here.'), 'stats')?.status).toBe('info')
  })

  it('wants an author and a date', () => {
    expect(item(runGeoCheck('# T\n\nx'), 'author-date')?.status).toBe('warn')
    const m = meta({ author: 'Jane Doe', datePublished: '2026-01-02' })
    expect(item(runGeoCheck('# T\n\nx', { meta: m }), 'author-date')?.status).toBe('pass')
    expect(
      item(runGeoCheck('# T\n\nBy Jane Doe\n\nUpdated: 2026-01-02\n\nx'), 'author-date')?.status
    ).toBe('pass')
  })

  it('likes self-contained paragraphs and descriptive headings', () => {
    const para = (start: string) => `${start} ${filler(35)}.`
    const good = runGeoCheck(
      `# T\n\n${para('Tea steeping')}\n\n${para('Water temperature')}\n\n${para('Herb choice')}`
    )
    expect(item(good, 'quotable')?.status).toBe('pass')
    const bad = runGeoCheck(`# T\n\n${para('This')}\n\n${para('It')}\n\n${para('However')}`)
    expect(item(bad, 'quotable')?.status).toBe('warn')
    const vague = runGeoCheck('# T\n\n## Overview\n\nx\n\n## Conclusion\n\ny')
    expect(item(vague, 'headings-descriptive')?.status).toBe('warn')
    // short but meaningful headings, including "FAQ", are fine
    const fine = runGeoCheck('# T\n\n## FAQ\n\nx\n\n## Pricing\n\ny')
    expect(item(fine, 'headings-descriptive')?.status).toBe('pass')
  })

  it('never throws on odd input', () => {
    for (const text of ['', '#', '## FAQ', '### Q?', '|', '```']) {
      expect(runGeoCheck(text).score).toBeGreaterThanOrEqual(0)
    }
  })
})

describe('schema', () => {
  it('builds Article schema without empty fields', () => {
    const a = articleSchema({
      headline: 'x'.repeat(200),
      description: '',
      keywords: ['tea', ' ', 'brewing'],
      wordCount: 500,
      meta: { author: 'Jane Doe', datePublished: '2026-01-02', dateModified: 'not a date' }
    })
    expect(a['@type']).toBe('Article')
    expect((a.headline as string).length).toBe(110)
    expect(a.author).toEqual({ '@type': 'Person', name: 'Jane Doe' })
    expect(a.datePublished).toBe('2026-01-02')
    expect('dateModified' in a).toBe(false)
    expect('description' in a).toBe(false)
    expect(a.keywords).toBe('tea, brewing')
  })

  it('builds FAQPage schema, or nothing when there are no questions', () => {
    expect(faqSchema([])).toBeNull()
    const f = faqSchema([{ question: 'Q?', answer: 'A.' }]) as {
      mainEntity: Array<{ name: string }>
    }
    expect(f.mainEntity[0]?.name).toBe('Q?')
  })

  it('cannot be used to break out of the script tag', () => {
    const s = toJsonLdScript(
      faqSchema([{ question: 'x</script><script>alert(1)</script>?', answer: 'a' }]) as object
    )
    expect(s.startsWith('<script type="application/ld+json">')).toBe(true)
    expect(s.match(/<\/script>/g)).toHaveLength(1)
    expect(JSON.parse(s.replace(/^<script[^>]*>|<\/script>$/g, '')).mainEntity[0].name).toContain(
      '</script>'
    )
  })

  it('validates dates', () => {
    expect(isIsoDate('2026-02-28')).toBe(true)
    expect(isIsoDate('2026-02-30')).toBe(false)
    expect(isIsoDate('02/28/2026')).toBe(false)
    expect(isIsoDate('')).toBe(false)
  })
})
