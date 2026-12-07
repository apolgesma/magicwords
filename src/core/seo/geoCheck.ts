import { parseStructure, readableText, type Block, type Structure } from '../text/markdown'
import { sentenceRanges, wordList } from '../text/readability'
import { analyzeKeywords, keywordForms } from './keywords'
import { containsPhrase } from '../text/phrases'
import { extractFaq, isQuestionHeading } from './schema'
import {
  buildReport,
  type CheckItem,
  type CheckReport,
  type KeywordInput,
  type PageMeta,
  type TextRange
} from './types'

/**
 * Checks whether an article is easy for an AI answer engine (Google AI Overviews, ChatGPT,
 * Perplexity) to quote. These are widely recommended practices, not a guarantee of being cited:
 * the engines differ and nobody outside them knows exactly how they choose.
 */

const FILLER_OPENER =
  /^(?:in today'?s|in the (?:modern|digital|fast[- ]paced|ever)|welcome to|in this (?:article|post|guide|blog|tutorial)|have you ever wondered|are you (?:looking|wondering)|when it comes to|as we all know|since the dawn|in (?:the world|a world) of|let'?s (?:dive|talk|explore)|it'?s no secret)/i

const GENERIC_HEADING =
  /^(?:introduction|intro|overview|summary|conclusion|final thoughts|content|section|more|other|misc(?:ellaneous)?|details|information|background)$/i

const REFERS_BACK =
  /^(?:this|that|these|those|it|they|he|she|however|also|and|but|so|then|additionally|moreover|furthermore|therefore|thus|still|yet|here)\b/i

const SOURCE_WORDS =
  /\b(?:according to|source:|sources?\b|study|studies|survey|research|report|poll|analysis|data from|published|found that|estimates?)\b|\(\d{4}\)|\[\d+\]|https?:\/\//i

const STAT =
  /\d+(?:[.,]\d+)?\s*(?:%|percent|per cent)|[$€£]\s?\d|\b\d{1,3}(?:,\d{3})+\b|\b\d+(?:\.\d+)?\s*(?:million|billion|thousand|times|x)\b/i

const DEFINITION =
  /\b(?:is|are|refers to|means|is defined as|can be defined as)\s+(?:a|an|the|any)\b/i

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

export interface GeoOptions {
  keywords?: KeywordInput
  meta?: PageMeta
}

export function runGeoCheck(plain: string, opts: GeoOptions = {}): CheckReport {
  const kw: KeywordInput = opts.keywords ?? { main: '', secondary: [] }
  const meta = opts.meta
  const s = parseStructure(plain)
  const items: CheckItem[] = []
  const add = (i: CheckItem): void => void items.push(i)
  const words = wordList(readableText(s)).length
  const main = analyzeKeywords(plain, kw, meta).find((k) => k.role === 'main')

  introCheck(s, main?.keyword ?? '', add)
  questionHeadings(s, add)
  faqCheck(s, add)
  definitionCheck(s, add)
  structureCheck(s, add)
  statsCheck(s, plain, add)
  authorCheck(plain, meta, add)
  quotableCheck(s, add)
  headingQuality(s, add)
  if (words < 150) {
    add({
      id: 'short',
      label: 'Enough to quote',
      status: 'info',
      detail: 'The article is very short, so some checks may not apply yet.'
    })
  }
  return buildReport(items)
}

type Add = (i: CheckItem) => void

function introCheck(s: Structure, keyword: string, add: Add): void {
  const titleIdx = s.blocks.findIndex((b) => b.type === 'heading' && b.level === 1)
  const after = s.blocks.slice(titleIdx + 1)
  const intro = after.find((b) => b.type === 'paragraph')
  const label = 'Opens with a direct answer'
  if (!intro) {
    add({
      id: 'intro',
      label,
      status: 'fail',
      weight: 2,
      detail: 'No opening paragraph.',
      fix: 'Right under the title, answer the main question in 1-3 sentences.'
    })
    return
  }
  const n = wordList(intro.text).length
  const filler = FILLER_OPENER.test(intro.text)
  const subject = keyword ? keywordForms(keyword).some((f) => containsPhrase(intro.text, f)) : null
  const problems: string[] = []
  if (filler) problems.push('starts with filler')
  if (n > 80) problems.push(`is ${n} words long`)
  if (n < 12) problems.push('is very short')
  if (subject === false) problems.push('does not mention the main keyword')
  add({
    id: 'intro',
    label,
    status: problems.length === 0 ? 'pass' : filler || n > 120 ? 'fail' : 'warn',
    weight: 2,
    detail:
      problems.length === 0
        ? `The opening paragraph (${n} words) gets to the point.`
        : `The opening paragraph ${problems.join(' and ')}.`,
    fix:
      problems.length === 0
        ? undefined
        : 'Put the answer first: 40-60 words that state the point, then explain. Skip "In today\'s world...".',
    at: [{ from: intro.from, to: intro.to }]
  })
}

function questionHeadings(s: Structure, add: Add): void {
  const hs = s.headings.filter((h) => h.level >= 2 && h.level <= 3)
  if (hs.length < 2) return
  const q = hs.filter((h) => isQuestionHeading(h.text))
  const share = q.length / hs.length
  add({
    id: 'question-headings',
    label: 'Question-style headings',
    status: q.length >= 3 || share >= 0.4 ? 'pass' : q.length >= 1 ? 'warn' : 'warn',
    detail: `${q.length} of ${hs.length} subheadings are questions.`,
    fix:
      q.length >= 3 || share >= 0.4
        ? undefined
        : 'Phrase some headings as the questions people ask: "How does X work?".'
  })
}

function faqCheck(s: Structure, add: Add): void {
  const { pairs, hasFaqHeading } = extractFaq(s)
  add({
    id: 'faq',
    label: 'FAQ section',
    status: pairs.length >= 3 ? 'pass' : 'warn',
    detail:
      pairs.length >= 3
        ? `${plural(pairs.length, 'question')} with answers${hasFaqHeading ? '' : ' (but no "FAQ" heading)'}.`
        : pairs.length > 0
          ? `Only ${plural(pairs.length, 'question')} with answers.`
          : 'No questions with answers found.',
    fix:
      pairs.length >= 3
        ? undefined
        : 'Add a "## FAQ" section with 3-5 real questions as "### Question?" headings, each followed by a short answer.'
  })
}

function definitionCheck(s: Structure, add: Add): void {
  const whatIs = s.blocks.findIndex(
    (b) => b.type === 'heading' && /^what\s+(?:is|are)\b/i.test(b.text)
  )
  let ok = false
  let at: TextRange[] | undefined
  if (whatIs >= 0) {
    const ans = s.blocks.slice(whatIs + 1).find((b) => b.type === 'paragraph')
    if (ans && wordList(ans.text).length <= 60) {
      ok = true
      at = [{ from: ans.from, to: ans.to }]
    }
  }
  if (!ok) {
    const intro = s.paragraphs
      .slice(0, 2)
      .map((p) => p.text)
      .join(' ')
    const first150 = wordList(intro).slice(0, 150).join(' ')
    ok = DEFINITION.test(first150)
  }
  add({
    id: 'definition',
    label: 'Clear definition',
    status: ok ? 'pass' : 'warn',
    detail: ok
      ? 'The topic is defined in a short, direct sentence.'
      : 'No short definition of the topic found near the top.',
    fix: ok
      ? undefined
      : 'Define the topic in one sentence: "X is a ...". Under a "What is X?" heading, keep the answer under 60 words.',
    at
  })
}

function structureCheck(s: Structure, add: Add): void {
  const lists = s.lists.filter((l) => (l.items?.length ?? 0) >= 3)
  const n = lists.length + s.tables.length
  add({
    id: 'lists-tables',
    label: 'Lists or tables',
    status: n > 0 ? 'pass' : 'warn',
    detail:
      n > 0
        ? `${plural(lists.length, 'list')} and ${plural(s.tables.length, 'table')}.`
        : 'No lists (3+ items) or tables.',
    fix:
      n > 0
        ? undefined
        : 'Steps, options and comparisons are easy to quote as a "- " list or a table.'
  })
}

function statsCheck(s: Structure, plain: string, add: Add): void {
  const stats: Array<{ range: TextRange; sourced: boolean }> = []
  for (const b of s.blocks as Block[]) {
    if (b.type !== 'paragraph' && b.type !== 'list') continue
    const blockHasLink = s.links.some((l) => l.from >= b.from && l.from <= b.to)
    for (const sent of sentenceRanges(plain.slice(b.from, b.to))) {
      if (STAT.test(sent.text)) {
        stats.push({
          range: { from: b.from + sent.from, to: b.from + sent.to },
          sourced: SOURCE_WORDS.test(sent.text) || blockHasLink
        })
      }
    }
  }
  if (stats.length === 0) {
    add({
      id: 'stats',
      label: 'Statistics have sources',
      status: 'info',
      detail:
        'No statistics found. Specific numbers, with a source, give an answer engine something to quote.'
    })
    return
  }
  const bare = stats.filter((x) => !x.sourced)
  add({
    id: 'stats',
    label: 'Statistics have sources',
    status: bare.length === 0 ? 'pass' : bare.length === stats.length ? 'fail' : 'warn',
    detail:
      bare.length === 0
        ? `All ${plural(stats.length, 'statistic')} name a source.`
        : `${bare.length} of ${stats.length} statistics have no source.`,
    fix:
      bare.length === 0
        ? undefined
        : 'Say where each number comes from: "according to the 2025 WHO report", or link to it.',
    at: bare.slice(0, 20).map((x) => x.range)
  })
}

function authorCheck(plain: string, meta: PageMeta | undefined, add: Add): void {
  const hasAuthor =
    !!meta?.author.trim() || /(?:^|\n)\s*(?:written\s+)?by\s+\p{Lu}[\p{L}'.-]+/iu.test(plain)
  const hasDate =
    !!meta?.datePublished.trim() ||
    /\b(?:last\s+)?(?:updated|published|reviewed)\b[:\s]+\S/i.test(plain)
  add({
    id: 'author-date',
    label: 'Author and date',
    status: hasAuthor && hasDate ? 'pass' : hasAuthor || hasDate ? 'warn' : 'warn',
    detail: `${hasAuthor ? 'Author is named' : 'No author'}; ${hasDate ? 'date is given' : 'no date'}.`,
    fix:
      hasAuthor && hasDate
        ? undefined
        : 'Fill in the author and dates under Page details (or write "By Name" and "Updated: date" in the text). They show who stands behind it and how fresh it is.'
  })
}

function quotableCheck(s: Structure, add: Add): void {
  const paras = s.paragraphs
  if (paras.length < 3) return
  const good = paras.filter((p) => {
    const n = wordList(p.text).length
    return n >= 20 && n <= 90 && !REFERS_BACK.test(p.text)
  })
  const share = good.length / paras.length
  add({
    id: 'quotable',
    label: 'Self-contained paragraphs',
    status: share >= 0.4 ? 'pass' : 'warn',
    detail: `${good.length} of ${paras.length} paragraphs (${Math.round(share * 100)}%) are 20-90 words and make sense on their own.`,
    fix:
      share >= 0.4
        ? undefined
        : 'Write paragraphs that can be lifted out whole: one idea, 20-90 words, naming the subject instead of starting with "This" or "It".'
  })
}

function headingQuality(s: Structure, add: Add): void {
  const generic = s.headings.filter((h) => h.level >= 2 && GENERIC_HEADING.test(h.text.trim()))
  if (s.headings.filter((h) => h.level >= 2).length === 0) return
  add({
    id: 'headings-descriptive',
    label: 'Descriptive headings',
    status: generic.length === 0 ? 'pass' : 'warn',
    detail:
      generic.length === 0
        ? 'Each subheading says what its section answers.'
        : `Vague: ${generic
            .slice(0, 4)
            .map((h) => `"${h.text}"`)
            .join(', ')}.`,
    fix:
      generic.length === 0
        ? undefined
        : 'Replace "Overview" or "Conclusion" with what the section actually says.',
    at: generic.map((h) => ({ from: h.from, to: h.to }))
  })
}
