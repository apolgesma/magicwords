import { describe, expect, it } from 'vitest'
import { runGeoCheck } from '../src/core/seo/geoCheck'
import { analyzeKeywords } from '../src/core/seo/keywords'
import { runSeoCheck } from '../src/core/seo/seoCheck'
import { extractFaq } from '../src/core/seo/schema'
import { parseStructure } from '../src/core/text/markdown'
import { GOOD_ARTICLE, GOOD_META, KEYWORDS, NO_META, WEAK_ARTICLE } from './fixtures/articles'

/**
 * These guard against the checks drifting into false alarms (flagging a well-written article)
 * or going soft (passing a poor one). The thresholds were tuned against these two articles.
 */
describe('calibration: a well-structured article', () => {
  const seo = runSeoCheck(GOOD_ARTICLE, { keywords: KEYWORDS, meta: GOOD_META })
  const geo = runGeoCheck(GOOD_ARTICLE, { keywords: KEYWORDS, meta: GOOD_META })
  const status = (r: typeof seo, id: string) => r.items.find((i) => i.id === id)?.status

  it('scores high on both checks', () => {
    expect(seo.score).toBeGreaterThanOrEqual(85)
    expect(geo.score).toBeGreaterThanOrEqual(95)
  })

  it('is not accused of keyword stuffing (11 uses in ~480 words)', () => {
    const [k] = analyzeKeywords(GOOD_ARTICLE, KEYWORDS, GOOD_META)
    expect(k?.count).toBeGreaterThanOrEqual(10)
    expect(k?.density).toBeLessThan(3)
    expect(k?.status).toBe('ok')
    expect(status(seo, 'kw-density')).toBe('pass')
  })

  it('has no failed item in either check', () => {
    expect(seo.items.filter((i) => i.status === 'fail').map((i) => i.id)).toEqual([])
    expect(geo.items.filter((i) => i.status === 'fail').map((i) => i.id)).toEqual([])
  })

  it('passes the structural checks it should', () => {
    for (const id of [
      'title-present',
      'title-single',
      'title-length',
      'title-keyword',
      'heading-order',
      'kw-intro',
      'kw-headings',
      'meta-keyword',
      'readability',
      'passive',
      'placeholders'
    ]) {
      expect(status(seo, id), id).toBe('pass')
    }
    for (const id of [
      'intro',
      'question-headings',
      'faq',
      'definition',
      'lists-tables',
      'stats',
      'author-date',
      'headings-descriptive'
    ]) {
      expect(status(geo, id), id).toBe('pass')
    }
  })

  it('honestly notes only what is missing: it is short and has no links', () => {
    expect(seo.items.filter((i) => i.status === 'warn').map((i) => i.id)).toEqual([
      'length',
      'links'
    ])
    expect(geo.items.filter((i) => i.status === 'warn').map((i) => i.id)).toEqual([])
    expect(status(seo, 'meta-description')).toBe('pass') // 146 characters
  })

  it('finds its three FAQ entries', () => {
    expect(extractFaq(parseStructure(GOOD_ARTICLE)).pairs).toHaveLength(3)
  })

  it('scores clearly lower without its page details', () => {
    const bare = runSeoCheck(GOOD_ARTICLE, { keywords: KEYWORDS, meta: NO_META })
    expect(bare.score).toBeLessThan(seo.score)
    expect(bare.items.find((i) => i.id === 'meta-description')?.status).toBe('fail')
  })
})

describe('calibration: a poor article', () => {
  const seo = runSeoCheck(WEAK_ARTICLE, { keywords: KEYWORDS, meta: NO_META })
  const geo = runGeoCheck(WEAK_ARTICLE, { keywords: KEYWORDS, meta: NO_META })
  const failed = (r: typeof seo) => r.items.filter((i) => i.status === 'fail').map((i) => i.id)

  it('scores low on both checks', () => {
    expect(seo.score).toBeLessThan(55)
    expect(geo.score).toBeLessThan(60)
  })

  it('names the real problems', () => {
    expect(failed(seo)).toEqual(
      expect.arrayContaining([
        'meta-description',
        'heading-order',
        'kw-density',
        'kw-secondary',
        'length',
        'placeholders'
      ])
    )
    expect(failed(geo)).toContain('intro')
  })

  it('every problem comes with advice', () => {
    for (const i of [...seo.items, ...geo.items].filter(
      (x) => x.status === 'fail' || x.status === 'warn'
    )) {
      expect(i.fix, i.id).toBeTruthy()
    }
  })
})
