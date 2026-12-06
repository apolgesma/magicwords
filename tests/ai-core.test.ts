import { describe, expect, it } from 'vitest'
import {
  articleCalls,
  estimateArticle,
  estimateCost,
  estimateTokens,
  sectionsForWords
} from '../src/core/ai/estimate'
import { checkEdit, missingProtected } from '../src/core/ai/guards'
import { chunkText } from '../src/core/ai/chunk'
import { costOf, formatUsd, isModelId, modelInfo, addUsage, NO_USAGE } from '../src/core/ai/models'
import {
  AiParseError,
  extractJson,
  extractTagged,
  parseMeta,
  parseOutline,
  parseResearch,
  parseReview,
  parseSpinItems,
  parseSynonyms,
  parseTitles
} from '../src/core/ai/parse'
import {
  cleanDraft,
  draftPrompt,
  editPrompt,
  outlinePrompt,
  protectedRule,
  sectionBudget,
  spinPrompt,
  synonymsPrompt,
  titlesPrompt
} from '../src/core/ai/prompts'
import { applyPlan, planSpins } from '../src/core/ai/spinPlan'
import { stripSpins, validate } from '@core/spintax'

describe('models and cost', () => {
  it('prices tokens per million', () => {
    // Sonnet 5.5: $2 in, $10 out
    expect(
      costOf({ input: 1000, output: 500, cacheRead: 0, cacheWrite: 0 }, 'claude-sonnet-5-5')
    ).toBeCloseTo(0.007, 6)
    // Haiku 5.5: $0.10 in, $0.50 out
    expect(
      costOf({ input: 50_000, output: 50_000, cacheRead: 0, cacheWrite: 0 }, 'claude-haiku-5-5')
    ).toBeCloseTo(0.03, 6)
  })

  it('charges cache reads less and cache writes more than plain input', () => {
    const plain = costOf(
      { input: 10_000, output: 0, cacheRead: 0, cacheWrite: 0 },
      'claude-sonnet-5-5'
    )
    const read = costOf(
      { input: 0, output: 0, cacheRead: 10_000, cacheWrite: 0 },
      'claude-sonnet-5-5'
    )
    const write = costOf(
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 10_000 },
      'claude-sonnet-5-5'
    )
    expect(read).toBeLessThan(plain)
    expect(write).toBeGreaterThan(plain)
  })

  it('uses the higher Haiku rates past 100K prompt tokens', () => {
    const small = costOf(
      { input: 100_000, output: 1000, cacheRead: 0, cacheWrite: 0 },
      'claude-haiku-5-5'
    )
    const big = costOf(
      { input: 100_001, output: 1000, cacheRead: 0, cacheWrite: 0 },
      'claude-haiku-5-5'
    )
    expect(big).toBeGreaterThan(small * 4)
  })

  it('knows its models and treats unknown ones as free to count', () => {
    expect(isModelId('claude-opus-5-5')).toBe(true)
    expect(isModelId('gpt-4')).toBe(false)
    expect(modelInfo('claude-haiku-5-5')?.supportsFallbacks).toBe(false)
    expect(modelInfo('claude-sonnet-5-5')?.supportsFallbacks).toBe(true)
    expect(costOf({ input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, 'mystery')).toBe(0)
  })

  it('adds usage and formats money', () => {
    expect(
      addUsage(
        { ...NO_USAGE, input: 1, output: 2 },
        { input: 3, output: 4, cacheRead: 5, cacheWrite: 6 }
      )
    ).toEqual({ input: 4, output: 6, cacheRead: 5, cacheWrite: 6 })
    expect(formatUsd(0)).toBe('$0.00')
    expect(formatUsd(0.00123)).toBe('$0.0012')
    expect(formatUsd(0.1234)).toBe('$0.123')
    expect(formatUsd(12.345)).toBe('$12.35')
  })
})

describe('estimates', () => {
  const models = { quality: 'claude-sonnet-5-5', fast: 'claude-haiku-5-5' } as const

  it('guesses tokens from length', () => {
    expect(estimateTokens('')).toBe(0)
    expect(estimateTokens('x'.repeat(350))).toBe(100)
  })

  it('gives an ordered range', () => {
    const r = estimateCost([{ model: 'claude-sonnet-5-5', inputTokens: 1000, outputTokens: 1000 }])
    expect(r.low).toBeLessThan(r.expected)
    expect(r.expected).toBeLessThan(r.high)
  })

  it('plans the calls for one article', () => {
    const calls = articleCalls({ words: 1000, sections: 5 }, models)
    // title + outline + intro + 5 sections + meta
    expect(calls).toHaveLength(9)
    expect(calls[0]?.model).toBe('claude-haiku-5-5')
    expect(calls.at(-1)?.model).toBe('claude-haiku-5-5')
    expect(articleCalls({ words: 1000, sections: 5 }, models, { pickTitle: false })).toHaveLength(8)
  })

  it('costs more for longer articles, and a 1,000 word article is a few cents on Sonnet', () => {
    const short = estimateArticle({ words: 600, sections: 3 }, models)
    const long = estimateArticle({ words: 2000, sections: 9 }, models)
    expect(long.expected).toBeGreaterThan(short.expected)
    const mid = estimateArticle({ words: 1000, sections: 6 }, models)
    expect(mid.expected).toBeGreaterThan(0.005)
    expect(mid.high).toBeLessThan(0.5)
  })

  it('picks a sensible number of sections', () => {
    expect([sectionsForWords(300), sectionsForWords(1000), sectionsForWords(3000)]).toEqual([
      3, 6, 9
    ])
  })
})

describe('reading replies', () => {
  it('finds JSON among chatter and fences', () => {
    expect(extractJson('Sure! Here you go:\n```json\n{"a": [1, 2]}\n```\nHope it helps')).toEqual({
      a: [1, 2]
    })
    expect(extractJson('[1,2,3]')).toEqual([1, 2, 3])
  })
  it('copes with braces inside strings and trailing commas', () => {
    expect(extractJson('{"a": "x } y", "b": [1,2,],}')).toEqual({ a: 'x } y', b: [1, 2] })
  })
  it('rejects text with no usable JSON', () => {
    expect(() => extractJson('no json here')).toThrow(AiParseError)
    expect(() => extractJson('{"a": 1')).toThrow(/cut off/)
    expect(() => extractJson('{a: 1}')).toThrow(/could not be read/)
  })

  it('extracts tagged text', () => {
    expect(extractTagged('blah <result>\n  Hi there\n</result> bye', 'result')).toBe('Hi there')
    expect(extractTagged('<result>cut off', 'result')).toBe('cut off')
    expect(extractTagged('```\nplain\n```', 'result')).toBe('plain')
  })

  it('parses synonyms, titles and outlines', () => {
    expect(parseSynonyms('{"synonyms":["big","  large ","big","huge"]}')).toEqual([
      'big',
      'large',
      'huge'
    ])
    expect(parseSynonyms('["a","b"]')).toEqual(['a', 'b'])
    expect(() => parseSynonyms('{"synonyms":[]}')).toThrow(/No synonyms/)
    expect(parseTitles('{"titles":["One","Two"]}')).toEqual(['One', 'Two'])
    expect(
      parseOutline(
        '{"sections":[{"heading":"## What is X?","points":["a","b"]},{"heading":"","points":[]},{"heading":"Next","points":[]}]}'
      )
    ).toEqual([
      { heading: 'What is X?', points: ['a', 'b'] },
      { heading: 'Next', points: [] }
    ])
    expect(() => parseOutline('{"sections":[]}')).toThrow(/no usable/)
  })

  it('parses spin suggestions and keeps the original text untouched', () => {
    const items = parseSpinItems(
      '{"spins":[{"original":" quick ","alternatives":["fast","speedy","fast"]},{"original":"","alternatives":["x"]},{"original":"y","alternatives":[]}]}'
    )
    expect(items).toEqual([{ original: 'quick', alternatives: ['fast', 'speedy'] }])
  })

  it('parses meta details and tidies the FAQ', () => {
    const m = parseMeta(
      '{"metaTitle":"T","metaDescription":"D","faq":[{"question":"Why","answer":"Because."},{"q":"","a":"x"}]}'
    )
    expect(m.metaTitle).toBe('T')
    expect(m.faq).toEqual([{ question: 'Why?', answer: 'Because.' }])
    expect(() => parseMeta('{"metaTitle":"T"}')).toThrow(/missing/)
  })

  it('parses keyword research and maps loose intents', () => {
    const r = parseResearch(
      '{"groups":[{"topic":"Brewing","intent":"Informational","keywords":["a","b"]},{"topic":"Buy","intent":"transactional intent","keywords":["c"]},{"topic":"Odd","intent":"???","keywords":["d"]},{"topic":"","keywords":["e"]}],"questions":["Q1?"],"related":["r1"]}'
    )
    expect(r.groups.map((g) => [g.topic, g.intent])).toEqual([
      ['Brewing', 'informational'],
      ['Buy', 'transactional'],
      ['Odd', 'informational']
    ])
    expect(r.questions).toEqual(['Q1?'])
    expect(() => parseResearch('{"groups":[]}')).toThrow(/No keyword ideas/)
  })

  it('parses a review, dropping empty findings', () => {
    const r = parseReview(
      '{"summary":"S","findings":[{"excerpt":"abc","problem":"p","suggestion":"s","rewrite":"r"},{"excerpt":"x"},{"excerpt":"y","problem":"p2","suggestion":"s2"}],"gaps":["g1","g1","g2"]}'
    )
    expect(r.findings).toHaveLength(2)
    expect(r.findings[0]?.rewrite).toBe('r')
    expect(r.findings[1]?.rewrite).toBeUndefined()
    expect(r.gaps).toEqual(['g1', 'g2'])
  })
})

describe('prompts', () => {
  it('every prompt names its task and asks for a parseable reply', () => {
    const brief = {
      keyword: 'herbal tea',
      secondary: ['chamomile'],
      audience: 'beginners',
      tone: 'friendly',
      words: 1000
    }
    const specs = [
      synonymsPrompt({ sentence: 'A big dog.', word: 'big' }),
      editPrompt({ text: 'Hello', action: 'shorten' }),
      spinPrompt({ text: 'Hello', strength: 'light' }),
      titlesPrompt(brief),
      outlinePrompt(brief, 'T', 5)
    ]
    for (const s of specs) {
      const sys = typeof s.system === 'string' ? s.system : s.system.map((b) => b.text).join('\n')
      expect(sys.startsWith(`TASK: ${s.task}`)).toBe(true)
      expect(s.maxTokens).toBeGreaterThanOrEqual(1000)
    }
  })

  it('states protected words as a hard rule', () => {
    expect(protectedRule([])).toBe('')
    expect(protectedRule(['AcmeCorp', ' '])).toContain('"AcmeCorp"')
    const spec = editPrompt({ text: 'x', action: 'paraphrase', protectedPhrases: ['AcmeCorp'] })
    expect(spec.system).toContain('"AcmeCorp"')
    expect(
      spinPrompt({ text: 'x', strength: 'heavy', protectedPhrases: ['Brand'] }).system
    ).toContain('"Brand"')
  })

  it('marks the word in the sentence', () => {
    expect(synonymsPrompt({ sentence: 'The big dog barked.', word: 'big' }).user).toBe(
      'The «big» dog barked.'
    )
    expect(synonymsPrompt({ sentence: 'Other.', word: 'big' }).user).toContain('«big»')
  })

  it('asks for the right edit', () => {
    expect(editPrompt({ text: 'x', action: 'tone', tone: 'formal' }).system).toContain(
      'formal tone'
    )
    expect(editPrompt({ text: 'x', action: 'shorten' }).system).toContain('half')
    expect(editPrompt({ text: 'x', action: 'expand' }).system).toContain('one and a half')
  })

  it('splits the word budget between intro and sections', () => {
    expect(sectionBudget(1000, 6)).toEqual({ intro: 70, section: 155 })
    expect(sectionBudget(100, 6).section).toBe(80)
  })

  it('puts the shared brief in a cached block and the changing part after it', () => {
    const brief = { keyword: 'k', secondary: [], audience: '', tone: '', words: 800 }
    const outline = [
      { heading: 'What is K?', points: ['define it'] },
      { heading: 'Why K?', points: [] }
    ]
    const a = draftPrompt({ brief, title: 'T', outline, part: { kind: 'intro' }, written: '' })
    const b = draftPrompt({
      brief,
      title: 'T',
      outline,
      part: { kind: 'section', index: 1 },
      written: 'Earlier text.'
    })
    expect(Array.isArray(a.system) && a.system[0]?.cache).toBe(true)
    // the cached block is byte-identical for every part, so it can be reused
    expect(JSON.stringify(a.system)).toBe(JSON.stringify(b.system))
    expect(a.user).toContain('2 to 3 sentences')
    expect(b.user).toContain('ALREADY WRITTEN:\nEarlier text.')
    expect(b.user).toContain('## Why K?')
  })

  it('cleans a drafted part', () => {
    expect(cleanDraft('```markdown\n## H\n\ntext\n```')).toBe('## H\n\ntext')
    expect(cleanDraft("Here's the section:\n\n## H\n\ntext")).toBe('## H\n\ntext')
    expect(cleanDraft('  plain  ')).toBe('plain')
  })
})

describe('guarding an AI edit', () => {
  const original = 'AcmeCorp makes herbal tea for people who like quiet mornings and a good book.'

  it('finds protected words that went missing', () => {
    expect(
      missingProtected(original, 'A company makes tea.', ['AcmeCorp', 'herbal tea', 'absent'])
    ).toEqual(['AcmeCorp', 'herbal tea'])
    expect(missingProtected(original, original, ['AcmeCorp'])).toEqual([])
  })

  it('rejects an edit that drops a protected word, or changes nothing', () => {
    expect(
      checkEdit(original, 'We sell herbal tea to calm readers.', 'paraphrase', ['AcmeCorp'])
        .problems[0]
    ).toMatch(/AcmeCorp/)
    expect(checkEdit(original, original, 'paraphrase').problems).toContain(
      'The text came back unchanged.'
    )
    expect(checkEdit(original, '', 'paraphrase').problems[0]).toMatch(/no text/)
  })

  it('warns when the length does not fit the request', () => {
    expect(checkEdit(original, original.replace('makes', 'brews'), 'shorten').warnings[0]).toMatch(
      /length changed/
    )
    expect(
      checkEdit(original, 'AcmeCorp brews herbal tea.', 'shorten', ['AcmeCorp']).warnings
    ).toEqual([])
    expect(checkEdit(original, `${original} ${original}`, 'expand').warnings).toEqual([])
  })

  it('accepts a good paraphrase', () => {
    const r = checkEdit(
      original,
      'AcmeCorp brews herbal tea for anyone who enjoys calm mornings with a good book.',
      'paraphrase',
      ['AcmeCorp', 'herbal tea']
    )
    expect(r).toEqual({ problems: [], warnings: [] })
  })
})

describe('planning AI spins', () => {
  const text = 'The quick brown fox jumps over the lazy dog. The quick fox is happy.'

  it('places each suggestion at the first suitable spot and keeps the original first', () => {
    const plan = planSpins(text, [
      { original: 'quick', alternatives: ['fast', 'speedy'] },
      { original: 'lazy dog', alternatives: ['sleepy hound'] }
    ])
    expect(plan.skipped).toEqual([])
    const out = applyPlan(text, plan)
    expect(out).toBe(
      'The {quick|fast|speedy} brown fox jumps over the {lazy dog|sleepy hound}. The quick fox is happy.'
    )
    expect(validate(out)).toEqual([])
    expect(stripSpins(out)).toBe(text)
  })

  it('uses a later occurrence when the same phrase is suggested twice', () => {
    const plan = planSpins(text, [
      { original: 'quick', alternatives: ['fast'] },
      { original: 'quick', alternatives: ['rapid'] }
    ])
    expect(plan.spins.map((s) => text.slice(s.start, s.end))).toEqual(['quick', 'quick'])
    expect(plan.spins[0]?.start).toBeLessThan(plan.spins[1]?.start ?? 0)
    expect(stripSpins(applyPlan(text, plan))).toBe(text)
  })

  it('applies only the accepted spins', () => {
    const plan = planSpins(text, [
      { original: 'brown', alternatives: ['tan'] },
      { original: 'happy', alternatives: ['glad'] }
    ])
    expect(applyPlan(text, plan, new Set([plan.spins[1]?.id ?? -1]))).toBe(
      'The quick brown fox jumps over the lazy dog. The quick fox is {happy|glad}.'
    )
  })

  it('matches whole words only, ignoring case, and adopts the text capitalisation', () => {
    const t = 'Quickly the Quick fox ran.'
    const plan = planSpins(t, [{ original: 'quick', alternatives: ['fast'] }])
    expect(applyPlan(t, plan)).toBe('Quickly the {Quick|Fast} fox ran.')
  })

  it('never touches text that is already spun, headings, links or code', () => {
    const t =
      '# The quick title\n\nSee [quick link](https://quick.example.com/quick) and {quick|fast} and `code`.\n\n```\nquick\n```\n\nA quick word.'
    const plan = planSpins(t, [{ original: 'quick', alternatives: ['rapid'] }])
    expect(plan.spins).toHaveLength(1)
    expect(t.slice(plan.spins[0]?.start, (plan.spins[0]?.start ?? 0) + 15)).toBe('quick word.')
    expect(validate(applyPlan(t, plan))).toEqual([])
  })

  it('never replaces a protected word, and keeps it in alternatives of a phrase that contains it', () => {
    const t = 'AcmeCorp sells herbal tea. We love herbal tea.'
    const p = planSpins(
      t,
      [{ original: 'herbal tea', alternatives: ['plant tea', 'herbal infusion'] }],
      ['herbal tea']
    )
    // every occurrence overlaps the protected phrase and no alternative keeps it
    expect(p.spins).toEqual([])
    expect(p.skipped[0]?.reason).toBe('protected')
    const keep = planSpins(
      t,
      [{ original: 'sells herbal tea', alternatives: ['offers herbal tea', 'makes tea'] }],
      ['herbal tea']
    )
    expect(keep.spins[0]?.alternatives).toEqual(['offers herbal tea'])
    const brand = planSpins(t, [{ original: 'AcmeCorp', alternatives: ['The firm'] }], ['AcmeCorp'])
    expect(brand.spins).toEqual([])
  })

  it('skips suggestions it cannot place safely and says why', () => {
    const plan = planSpins(text, [
      { original: 'not in the text', alternatives: ['x'] },
      { original: 'fox', alternatives: ['fox', 'FOX'] }, // nothing new
      { original: 'a|b', alternatives: ['c'] },
      { original: 'x', alternatives: ['y'] }
    ])
    expect(plan.skipped.map((s) => s.reason)).toEqual([
      'not-found',
      'no-alternatives',
      'unsafe-text',
      'unsafe-text'
    ])
  })

  it('cleans alternatives: braces, pipes and line breaks cannot corrupt the spintax', () => {
    const plan = planSpins('A big dog.', [
      { original: 'big', alternatives: ['hu|ge', 'gi{ant}', 'vast\nbroad'] }
    ])
    const out = applyPlan('A big dog.', plan)
    expect(validate(out)).toEqual([])
    expect(stripSpins(out)).toBe('A big dog.')
    expect(out).toBe('A {big|huge|giant|vast broad} dog.')
  })

  it('handles an unclosed brace by leaving the rest of the text alone', () => {
    const t = 'A quick start {unfinished quick'
    const plan = planSpins(t, [{ original: 'quick', alternatives: ['fast'] }])
    expect(plan.spins).toHaveLength(1)
    expect(plan.spins[0]?.start).toBe(2)
  })
})

describe('chunkText', () => {
  const para = (n: number, tag: string): string =>
    Array.from({ length: n }, (_, i) => `${tag}${i}`).join(' ') + '.'

  it('keeps small texts in one piece', () => {
    expect(chunkText('One two three.\n\nFour five.')).toHaveLength(1)
    expect(chunkText('')).toEqual([])
  })

  it('splits at paragraph breaks and covers every word exactly once', () => {
    const text = [para(500, 'a'), para(500, 'b'), para(500, 'c'), para(500, 'd')].join('\n\n')
    const chunks = chunkText(text, 1200)
    expect(chunks.length).toBe(2)
    for (const c of chunks) expect(text.slice(c.from, c.to)).toBe(c.text)
    const words = chunks.flatMap((c) => c.text.match(/\w+/g) ?? [])
    expect(words).toHaveLength(2000)
    expect(chunks[0]?.to).toBeLessThanOrEqual(chunks[1]?.from ?? 0)
  })

  it('splits one huge paragraph at sentence ends', () => {
    const sentence = (i: number): string => `Sentence ${i} has exactly seven words in it.`
    const big = Array.from({ length: 400 }, (_, i) => sentence(i)).join(' ')
    const chunks = chunkText(big, 500)
    expect(chunks.length).toBeGreaterThan(3)
    for (const c of chunks) {
      expect(big.slice(c.from, c.to)).toBe(c.text)
      expect(c.text.trim().endsWith('.')).toBe(true)
    }
    expect(chunks.flatMap((c) => c.text.match(/Sentence/g) ?? [])).toHaveLength(400)
  })
})
