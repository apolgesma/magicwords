import { describe, expect, it } from 'vitest'
import { estimateCheck, copyscapeSearchCost, originalityCredits } from '../src/core/checks/estimate'
import { CheckError, classifyMessage } from '../src/core/checks/errors'
import { findPhrase, matchRanges, segments, splitMatched } from '../src/core/checks/match'
import {
  parseCopyscape,
  parseCopyscapeBalance,
  parseGptzero,
  parseGptzeroUsage,
  parseOriginalityBalance,
  parseOriginalityDetection,
  parseOriginalityPlagiarism
} from '../src/core/checks/parse'
import { buildQualityReport, gradeOf, statusOf } from '../src/core/checks/quality'
import { qualityToHtml } from '../src/core/checks/reportHtml'
import { improvementTips } from '../src/core/checks/tips'
import { textHash } from '../src/core/checks/types'
import type { DetectionResult, PlagiarismResult } from '../src/core/checks/types'
import type { CheckReport } from '../src/core/seo/types'

const code = (fn: () => unknown): string => {
  try {
    fn()
  } catch (e) {
    return e instanceof CheckError ? e.code : 'other'
  }
  return 'none'
}

describe('cost estimates', () => {
  it('prices a Copyscape search: 3c for 200 words, 1c per further 100 or part', () => {
    expect(copyscapeSearchCost(1)).toBe(0.03)
    expect(copyscapeSearchCost(200)).toBe(0.03)
    expect(copyscapeSearchCost(201)).toBe(0.04)
    expect(copyscapeSearchCost(300)).toBe(0.04)
    expect(copyscapeSearchCost(301)).toBe(0.05)
    expect(copyscapeSearchCost(1500)).toBe(0.16)
  })

  it('counts Originality.ai credits per 100 words, at least one', () => {
    expect(originalityCredits(0)).toBe(1)
    expect(originalityCredits(100)).toBe(1)
    expect(originalityCredits(101)).toBe(2)
    expect(originalityCredits(1500)).toBe(15)
  })

  it('says plainly when the price is not known', () => {
    const e = estimateCheck('detect', 'gptzero', 800)
    expect(e.usd).toBeNull()
    expect(e.credits).toBeNull()
    expect(e.text).toMatch(/credits from your GPTZero plan/)
  })

  it('shows the Copyscape limit and calls test mode free', () => {
    const e = estimateCheck('plagiarism', 'copyscape', 1000, { maxSpendUsd: 0.5 })
    expect(e.usd).toBe(0.11)
    expect(e.note).toMatch(/\$0\.50 per check/)
    expect(estimateCheck('plagiarism', 'copyscape', 1000, { testMode: true }).usd).toBe(0)
  })
})

describe('error wording', () => {
  it('classifies free-text provider errors', () => {
    expect(classifyMessage('No credits remaining')).toBe('credits')
    expect(classifyMessage('Invalid username or API key')).toBe('auth')
    expect(classifyMessage('Spend limit exceeded')).toBe('limit')
    expect(classifyMessage('Something odd')).toBe('bad-request')
  })
})

describe('finding matched text', () => {
  const article = 'I didn’t realize how convenient it is to stay connected.\nIt took a few visits.'

  it('ignores quote style, spacing and case', () => {
    const r = findPhrase(article, "i didn't realize  how convenient it is")
    expect(r).not.toBeNull()
    expect(article.slice(r!.from, r!.to)).toBe('I didn’t realize how convenient it is')
  })

  it('finds text across a line break and strips the ellipsis', () => {
    expect(findPhrase(article, '... stay connected. It took a few ...')).not.toBeNull()
  })

  it('ignores very short or missing phrases', () => {
    expect(findPhrase(article, 'stay connected')).toBeNull()
    expect(findPhrase(article, 'nothing like this at all')).toBeNull()
  })

  it('splits a service quote into pieces', () => {
    expect(splitMatched('one two three four ... five six seven\nlast one here')).toEqual([
      'one two three four',
      'five six seven',
      'last one here'
    ])
  })

  it('merges overlapping ranges and cuts the text into segments', () => {
    const text = 'alpha beta gamma delta epsilon zeta eta'
    const ranges = matchRanges(text, ['alpha beta gamma delta', 'gamma delta epsilon zeta'])
    expect(ranges).toEqual([{ from: 0, to: 35 }])
    const seg = segments(text, ranges)
    expect(seg.map((s) => s.hit)).toEqual([true, false])
    expect(seg.map((s) => s.text).join('')).toBe(text)
  })
})

describe('Copyscape reply', () => {
  const full = {
    querywords: 400,
    cost: 0.06,
    count: 2,
    allpercentmatched: 35,
    allwordsmatched: 140,
    result: [
      {
        index: 1,
        url: 'https://a.example/post',
        title: 'A <b>post</b>',
        textsnippet: 'some <b>quoted</b> text',
        minwordsmatched: 40,
        percentmatched: 12,
        wordsmatched: 48,
        textmatched: 'one two three four five ... six seven eight nine'
      },
      {
        index: 2,
        url: 'https://b.example/page',
        title: 'B',
        textsnippet: 'x',
        minwordsmatched: 90,
        percentmatched: 30,
        wordsmatched: 120
      }
    ]
  }

  it('reads a full comparison, biggest match first', () => {
    const r = parseCopyscape(full, { testMode: false })
    expect(r.percentMatched).toBe(35)
    expect(r.checkedWords).toBe(400)
    expect(r.costUsd).toBe(0.06)
    expect(r.approximate).toBe(false)
    expect(r.matches.map((m) => m.url)).toEqual([
      'https://b.example/page',
      'https://a.example/post'
    ])
    expect(r.matches[1]?.title).toBe('A post')
    expect(r.matches[1]?.matched).toEqual(['one two three four five', 'six seven eight nine'])
  })

  it('falls back to the largest match, then to a labelled estimate', () => {
    const noAll = { ...full, allpercentmatched: undefined }
    expect(parseCopyscape(noAll, { testMode: false }).percentMatched).toBe(30)
    const rough = {
      querywords: 200,
      count: 1,
      result: [{ url: 'https://c.example', title: 'C', minwordsmatched: 50 }]
    }
    const r = parseCopyscape(rough, { testMode: false })
    expect(r.approximate).toBe(true)
    expect(r.percentMatched).toBe(25)
  })

  it('handles no results, one result as an object, and numbers sent as text', () => {
    expect(
      parseCopyscape({ querywords: '120', count: 0, cost: '0.03' }, { testMode: true })
    ).toMatchObject({
      percentMatched: 0,
      matches: [],
      costUsd: 0.03,
      testMode: true
    })
    const one = parseCopyscape(
      { querywords: 100, result: { url: 'https://d.example', title: 'D', percentmatched: '8' } },
      { testMode: false }
    )
    expect(one.matches).toHaveLength(1)
    expect(one.percentMatched).toBe(8)
  })

  it('turns an error reply into a classified error, and rubbish into bad-reply', () => {
    expect(code(() => parseCopyscape({ error: 'No credits remaining' }, { testMode: false }))).toBe(
      'credits'
    )
    expect(code(() => parseCopyscape({ error: 'Invalid API key' }, { testMode: false }))).toBe(
      'auth'
    )
    expect(code(() => parseCopyscape('<html>', { testMode: false }))).toBe('bad-reply')
    expect(code(() => parseCopyscape({ count: 1 }, { testMode: false }))).toBe('bad-reply')
  })

  it('reads the balance', () => {
    expect(parseCopyscapeBalance({ value: 999.5, today: 9990, total: 0 })).toEqual({
      usd: 999.5,
      searchesToday: 9990
    })
    expect(code(() => parseCopyscapeBalance({ error: 'Invalid username' }))).toBe('auth')
  })
})

describe('Originality.ai reply', () => {
  const body = {
    results: {
      credits: { used: 2 },
      ai: {
        model: 'model-5.0',
        prediction_label: 'human',
        ai_assisted_percent: 4,
        sentences: [
          { start_index: 0, end_index: 10, text: 'First sentence.', ai_score: 0 },
          { start_index: 10, end_index: 30, text: 'Second sentence here.', ai_score: 0.8 },
          { start_index: 30, end_index: 40, text: 'Third.', ai_score: 0.29 }
        ]
      },
      plagiarism: {
        score: 60,
        results: [
          {
            phrase: 'On my way to the office I used my phone',
            results: [
              {
                link: 'https://muckrack.com/x',
                title: 'Articles by X',
                scores: [
                  { score: 1, sentence: 'On my way to the office' },
                  { score: 0.7, sentence: 'other' }
                ]
              }
            ]
          },
          {
            phrase: 'But shortly after I exited the station',
            results: [
              {
                link: 'https://muckrack.com/x',
                title: 'Articles by X',
                scores: [{ score: 0.9, sentence: 'But shortly' }]
              },
              {
                link: 'https://other.example/y',
                title: 'Y',
                scores: [{ score: 0.5, sentence: 'zzz' }]
              }
            ]
          }
        ]
      }
    }
  }

  it('reads plagiarism and groups the phrases by page', () => {
    const r = parseOriginalityPlagiarism(body)
    expect(r.percentMatched).toBe(60)
    expect(r.credits).toBe(2)
    expect(r.matches.map((m) => m.url)).toEqual([
      'https://muckrack.com/x',
      'https://other.example/y'
    ])
    expect(r.matches[0]?.matched).toHaveLength(2)
    expect(r.matches[0]?.snippet).toBe('On my way to the office')
  })

  it('reads AI detection per sentence', () => {
    const r = parseOriginalityDetection(body)
    expect(r.label).toBe('human')
    expect(r.flaggedPercent).toBe(33)
    expect(r.sentences.map((s) => s.flagged)).toEqual([false, true, false])
    expect(r.headline).toMatch(/4% AI-assisted/)
    expect(r.credits).toBe(2)
  })

  it('accepts the same content without the results wrapper', () => {
    expect(parseOriginalityDetection(body.results).sentences).toHaveLength(3)
  })

  it('rejects replies without the needed part', () => {
    expect(
      code(() => parseOriginalityDetection({ results: { plagiarism: body.results.plagiarism } }))
    ).toBe('bad-reply')
    expect(code(() => parseOriginalityPlagiarism({ results: { ai: body.results.ai } }))).toBe(
      'bad-reply'
    )
    expect(code(() => parseOriginalityDetection({ error: 'Insufficient credits' }))).toBe('credits')
  })

  it('reads the balance', () => {
    expect(parseOriginalityBalance({ credits: 8646, subscriptionCredits: 1745 })).toEqual({
      credits: 8646
    })
    expect(code(() => parseOriginalityBalance({}))).toBe('bad-reply')
  })
})

describe('GPTZero reply', () => {
  const body = {
    version: '2026-10-07-base',
    documents: [
      {
        predicted_class: 'mixed',
        confidence_category: 'high',
        result_message:
          'Our detector is highly confident that the text may include parts written by AI',
        class_probabilities: { human: 0, ai: 0, mixed: 1 },
        sentences: [
          {
            sentence: 'A heading',
            generated_prob: 0,
            should_mask: true,
            highlight_sentence_for_ai: false
          },
          {
            sentence: 'Written by a person.',
            generated_prob: 0.1,
            should_mask: false,
            highlight_sentence_for_ai: false
          },
          {
            sentence: 'Sounds like a machine.',
            generated_prob: 0.99,
            should_mask: false,
            highlight_sentence_for_ai: true
          }
        ]
      }
    ]
  }

  it('reads the class, confidence and per-sentence flags; masked sentences are not scored', () => {
    const r = parseGptzero(body)
    expect(r.label).toBe('mixed')
    expect(r.confidence).toBe('high')
    expect(r.flaggedPercent).toBe(50)
    expect(r.sentences.map((s) => s.masked)).toEqual([true, false, false])
    expect(r.headline).toMatch(/highly confident/)
  })

  it('calls a rejected (too uncertain) result uncertain', () => {
    const doc = { ...body.documents[0], confidence_category: 'reject' }
    expect(parseGptzero({ documents: [doc] }).label).toBe('uncertain')
  })

  it('rejects an empty or error reply', () => {
    expect(code(() => parseGptzero({ documents: [] }))).toBe('bad-reply')
    expect(code(() => parseGptzero({ error: 'Text exceeds the maximum length' }))).toBe('too-long')
  })

  it('reads usage, including the unlimited plan', () => {
    expect(parseGptzeroUsage({ data: { credits_left: 429569, plan: 'Professional' } })).toEqual({
      creditsLeft: 429569,
      plan: 'Professional'
    })
    expect(parseGptzeroUsage({ data: { credits_left: null, plan: 'API' } }).creditsLeft).toBeNull()
  })
})

describe('quality report', () => {
  const report = (score: number): CheckReport => ({
    score,
    items: [],
    counts: { pass: 8, warn: 2, fail: 1, info: 0 }
  })
  const none = {
    seo: null,
    geo: null,
    keywords: [],
    readability: null,
    uniqueness: null,
    plagiarism: null,
    detection: null
  }

  it('is empty when nothing was checked', () => {
    const r = buildQualityReport(none)
    expect(r.overall).toBeNull()
    expect(r.checked).toBe(0)
    expect(r.parts.every((p) => p.status === 'missing')).toBe(true)
  })

  it('averages only what was measured, by weight', () => {
    const r = buildQualityReport({ ...none, seo: report(80), geo: report(40) })
    // seo weight 25, geo weight 15: (80*25 + 40*15) / 40 = 65
    expect(r.overall).toBe(65)
    expect(r.checked).toBe(2)
  })

  it('scores plagiarism as 100 minus the matched share, and flags old results', () => {
    const plag: PlagiarismResult = {
      provider: 'copyscape',
      checkedWords: 500,
      percentMatched: 20,
      approximate: false,
      matches: [],
      costUsd: 0.05,
      credits: null,
      testMode: false
    }
    const r = buildQualityReport({ ...none, plagiarism: plag, plagiarismStale: true })
    const p = r.parts.find((x) => x.id === 'plagiarism')!
    expect(p.score).toBe(80)
    expect(p.stale).toBe(true)
    expect(r.overall).toBe(80)
  })

  it('does not score a test-mode plagiarism result', () => {
    const plag: PlagiarismResult = {
      provider: 'copyscape',
      checkedWords: 500,
      percentMatched: 90,
      approximate: false,
      matches: [],
      costUsd: 0,
      credits: null,
      testMode: true
    }
    const r = buildQualityReport({ ...none, plagiarism: plag })
    expect(r.overall).toBeNull()
    expect(r.parts.find((x) => x.id === 'plagiarism')?.detail).toMatch(/test-mode/)
  })

  it('marks AI detection as a guide and scores it as 100 minus the flagged share', () => {
    const det: DetectionResult = {
      provider: 'gptzero',
      label: 'mixed',
      headline: 'Some AI',
      confidence: 'high',
      flaggedPercent: 30,
      sentences: [],
      credits: null
    }
    const p = buildQualityReport({ ...none, detection: det }).parts.find(
      (x) => x.id === 'detection'
    )!
    expect(p.guideOnly).toBe(true)
    expect(p.score).toBe(70)
  })

  it('scores keywords with the main one counting double', () => {
    const stat = (role: 'main' | 'secondary', status: 'ok' | 'missing') =>
      ({ keyword: role, role, status }) as never
    const r = buildQualityReport({
      ...none,
      keywords: [stat('main', 'ok'), stat('secondary', 'missing')]
    })
    expect(r.parts.find((x) => x.id === 'keywords')?.score).toBe(67)
  })

  it('maps scores to status and grade', () => {
    expect(statusOf(85)).toBe('good')
    expect(statusOf(65)).toBe('ok')
    expect(statusOf(10)).toBe('weak')
    expect(statusOf(null)).toBe('missing')
    expect(gradeOf(95)).toBe('Excellent')
    expect(gradeOf(null)).toBe('Not checked yet')
  })
})

describe('report as a web page', () => {
  it('escapes everything that came from outside and drops non-http links', () => {
    const plag: PlagiarismResult = {
      provider: 'copyscape',
      checkedWords: 10,
      percentMatched: 5,
      approximate: false,
      matches: [
        {
          url: 'javascript:alert(1)',
          title: '<script>alert(1)</script>',
          percent: 5,
          words: 3,
          snippet: '"><img src=x onerror=alert(1)>',
          matched: []
        }
      ],
      costUsd: 0.03,
      credits: null,
      testMode: false
    }
    const q = buildQualityReport({
      seo: null,
      geo: null,
      keywords: [],
      readability: null,
      uniqueness: null,
      plagiarism: plag,
      detection: null
    })
    const html = qualityToHtml(q, {
      title: '<b>Title</b>',
      generatedAt: '2026-12-03T10:00:00Z',
      words: 1234,
      plagiarism: plag,
      detection: null
    })
    expect(html).not.toMatch(/<script>|<img |<b>Title/)
    expect(html).not.toMatch(/href="javascript/)
    expect(html).toMatch(/1,234 words/)
    expect(html).toMatch(/Quality report/)
  })

  it('carries the warning with the AI-detection section', () => {
    const det: DetectionResult = {
      provider: 'originality',
      label: 'ai',
      headline: 'Rated ai',
      confidence: null,
      flaggedPercent: 50,
      sentences: [{ text: 'Flagged one.', aiScore: 0.9, flagged: true, masked: false }],
      credits: 1
    }
    const q = buildQualityReport({
      seo: null,
      geo: null,
      keywords: [],
      readability: null,
      uniqueness: null,
      plagiarism: null,
      detection: det
    })
    const html = qualityToHtml(q, {
      title: 'T',
      generatedAt: 'x',
      words: 5,
      plagiarism: null,
      detection: det
    })
    expect(html).toMatch(/AI detectors are guesses/)
    expect(html).toMatch(/Flagged one\./)
  })
})

describe('tips and hashing', () => {
  it('suggests specifics, experience and examples for a flat sentence', () => {
    const tips = improvementTips('Moreover, it is important to note that tea is good for people.')
    expect(tips.join(' ')).toMatch(/stock phrase/)
    expect(tips.join(' ')).toMatch(/specific/)
    expect(tips.join(' ')).toMatch(/your own experience/)
    expect(tips.length).toBeLessThanOrEqual(4)
  })

  it('does not ask for what a sentence already has', () => {
    const tips = improvementTips('When I tested Twinings in 2024, 3 of 5 bags burst.')
    expect(tips.join(' ')).not.toMatch(/Add a specific/)
    expect(tips.join(' ')).not.toMatch(/your own experience/)
  })

  it('hashes text so a change is noticed', () => {
    expect(textHash('abc')).toBe(textHash('abc'))
    expect(textHash('abc')).not.toBe(textHash('abd'))
  })
})
