import { containsPhrase, findPhraseRanges, generateOne, parse, createRng } from '../spintax'
import { parseStructure, readableText, type Structure } from '../text/markdown'
import { wordList } from '../text/readability'
import type { KeywordInput, PageMeta, TextRange } from './types'

export type KeywordStatus = 'missing' | 'low' | 'ok' | 'high'

export interface KeywordPlacement {
  title: boolean
  firstParagraph: boolean
  first100Words: boolean
  /** number of H2-H6 headings that contain the keyword */
  headings: number
  lastParagraph: boolean
  metaTitle: boolean | null
  metaDescription: boolean | null
}

export interface KeywordStat {
  keyword: string
  role: 'main' | 'secondary'
  count: number
  /** share of all words taken up by this keyword, in percent */
  density: number
  status: KeywordStatus
  message: string
  placement: KeywordPlacement
  /** every occurrence in the plain text, for highlighting */
  ranges: TextRange[]
}

/** The keyword and its simple plural forms: "red widget" also matches "red widgets". */
export function keywordForms(keyword: string): string[] {
  const k = keyword.trim()
  if (!k) return []
  const forms = [k, `${k}s`, `${k}es`]
  if (/[^aeiou]y$/i.test(k)) forms.push(`${k.slice(0, -1)}ies`)
  return forms
}

export function countKeyword(text: string, keyword: string): number {
  return findPhraseRanges(text, keywordForms(keyword)).length
}

function hasKeyword(text: string, keyword: string): boolean {
  return keywordForms(keyword).some((f) => containsPhrase(text, f))
}

/**
 * Density thresholds for the main keyword: how often it is used, as a percent of all words
 * (the usual definition: 11 uses in 477 words = 2.3%, whatever the phrase length).
 */
export const DENSITY = { low: 0.5, high: 3, stuffing: 4.5 } as const

function first100Words(s: Structure): string {
  const afterTitle =
    s.title === null
      ? s.blocks
      : s.blocks.slice(s.blocks.findIndex((b) => b.type === 'heading' && b.level === 1) + 1)
  const body = afterTitle
    .filter((b) => b.type !== 'code')
    .map((b) => b.text)
    .join(' ')
  return wordList(body).slice(0, 100).join(' ')
}

export function analyzeKeywords(
  plain: string,
  kw: KeywordInput,
  meta?: Pick<PageMeta, 'metaTitle' | 'metaDescription'>
): KeywordStat[] {
  const s = parseStructure(plain)
  const readable = readableText(s)
  const totalWords = Math.max(1, wordList(readable).length)
  const intro = first100Words(s)
  const firstPara = s.paragraphs[0]?.text ?? ''
  const lastPara = s.paragraphs[s.paragraphs.length - 1]?.text ?? ''

  const one = (keyword: string, role: 'main' | 'secondary'): KeywordStat => {
    const count = countKeyword(readable, keyword)
    const density = Math.round((count / totalWords) * 10000) / 100
    const ranges = findPhraseRanges(plain, keywordForms(keyword)).map((r) => ({
      from: r.start,
      to: r.end
    }))

    let status: KeywordStatus
    let message: string
    if (count === 0) {
      status = 'missing'
      message = 'Not used anywhere in the article.'
    } else if (role === 'main' && density >= DENSITY.high) {
      status = 'high'
      message =
        density >= DENSITY.stuffing
          ? `${density}% is keyword stuffing. Use it less, or use variations.`
          : `${density}% is a little high. Aim for ${DENSITY.low}-${DENSITY.high}%.`
    } else if (role === 'main' && density < DENSITY.low && totalWords >= 150) {
      status = 'low'
      message = `${density}% is low. Aim for ${DENSITY.low}-${DENSITY.high}%, which is about ${Math.max(1, Math.ceil((DENSITY.low / 100) * totalWords))} uses in this article.`
    } else if (role === 'secondary' && density >= DENSITY.high) {
      status = 'high'
      message = `${density}% is high for a secondary keyword.`
    } else {
      status = 'ok'
      message = `Used ${count} time${count === 1 ? '' : 's'} (${density}%).`
    }

    return {
      keyword,
      role,
      count,
      density,
      status,
      message,
      placement: {
        title: s.title !== null && hasKeyword(s.title, keyword),
        firstParagraph: hasKeyword(firstPara, keyword),
        first100Words: hasKeyword(intro, keyword),
        headings: s.headings.filter((h) => h.level >= 2 && hasKeyword(h.text, keyword)).length,
        lastParagraph: s.paragraphs.length > 1 && hasKeyword(lastPara, keyword),
        metaTitle: meta?.metaTitle ? hasKeyword(meta.metaTitle, keyword) : null,
        metaDescription: meta?.metaDescription ? hasKeyword(meta.metaDescription, keyword) : null
      },
      ranges
    }
  }

  const out: KeywordStat[] = []
  if (kw.main.trim()) out.push(one(kw.main.trim(), 'main'))
  const seen = new Set([kw.main.trim().toLowerCase()])
  for (const k of kw.secondary) {
    const t = k.trim()
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase())
      out.push(one(t, 'secondary'))
    }
  }
  return out
}

export interface KeywordSurvival {
  keyword: string
  /** share of sampled versions that still contain the keyword, 0-100 */
  percent: number
}

/**
 * Spinning can remove a keyword from some versions. Draw sample versions and report how
 * many still contain each keyword. Seeded so the numbers do not jump around.
 */
export function keywordSurvival(
  spun: string,
  keywords: string[],
  samples = 300,
  seed: number | string = 1
): KeywordSurvival[] {
  const list = keywords.map((k) => k.trim()).filter(Boolean)
  if (list.length === 0) return []
  const nodes = parse(spun).nodes
  const rng = createRng(seed)
  const hits = list.map(() => 0)
  for (let i = 0; i < samples; i++) {
    const v = generateOne(nodes, rng)
    list.forEach((k, j) => {
      if (hasKeyword(v, k)) hits[j] = (hits[j] as number) + 1
    })
  }
  return list.map((keyword, j) => ({
    keyword,
    percent: Math.round(((hits[j] as number) / samples) * 100)
  }))
}
