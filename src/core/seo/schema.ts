import type { Block, Structure } from '../text/markdown'
import { wordList } from '../text/readability'
import { isIsoDate, type PageMeta } from './types'

export interface FaqPair {
  question: string
  answer: string
}

const QUESTION_START =
  /^(?:what|why|how|when|where|who|whom|whose|which|can|could|should|would|will|does|do|did|is|are|was|were|has|have|am|may|might)\b/i
const FAQ_HEADING =
  /\b(?:faqs?|frequently asked|common questions|questions (?:and|&) answers|q\s*&\s*a)\b/i

export function isQuestion(text: string): boolean {
  const t = text.trim()
  return t.endsWith('?') || QUESTION_START.test(t)
}

/** A real question: ends with "?", or starts with a question word and is short. */
export function isQuestionHeading(text: string): boolean {
  const t = text.trim()
  return t.endsWith('?') || (QUESTION_START.test(t) && wordList(t).length <= 14)
}

const MAX_ANSWER_CHARS = 1500

function answerAfter(blocks: Block[], index: number): string {
  const parts: string[] = []
  for (let i = index + 1; i < blocks.length; i++) {
    const b = blocks[i] as Block
    if (b.type === 'heading') break
    if (b.type === 'paragraph' || b.type === 'list') {
      // a short paragraph ending in "?" is the next question, not part of this answer
      if (b.type === 'paragraph' && b.text.endsWith('?') && wordList(b.text).length <= 25) break
      parts.push(b.text)
    }
  }
  return parts.join(' ').slice(0, MAX_ANSWER_CHARS).trim()
}

export interface FaqResult {
  pairs: FaqPair[]
  /** a heading such as "FAQ" or "Frequently asked questions" exists */
  hasFaqHeading: boolean
}

/**
 * Question-and-answer pairs: a question heading (H2-H4) followed by its answer. Inside a FAQ
 * section, short paragraphs ending in "?" count as questions too.
 */
export function extractFaq(s: Structure): FaqResult {
  const blocks = s.blocks
  const faqIndex = blocks.findIndex((b) => b.type === 'heading' && FAQ_HEADING.test(b.text))
  const pairs: FaqPair[] = []
  blocks.forEach((b, i) => {
    const inFaq = faqIndex >= 0 && i > faqIndex
    // With an explicit FAQ section, only that section is the FAQ: other question headings
    // elsewhere in the article are ordinary content and must not end up in the markup.
    if (faqIndex >= 0 && !inFaq) return
    if (
      b.type === 'heading' &&
      (b.level ?? 0) >= 2 &&
      (b.level ?? 0) <= 4 &&
      isQuestionHeading(b.text)
    ) {
      const answer = answerAfter(blocks, i)
      if (answer) pairs.push({ question: b.text, answer })
    } else if (
      inFaq &&
      b.type === 'paragraph' &&
      b.text.endsWith('?') &&
      wordList(b.text).length <= 25
    ) {
      const answer = answerAfter(blocks, i)
      if (answer) pairs.push({ question: b.text, answer })
    }
  })
  return { pairs, hasFaqHeading: faqIndex >= 0 }
}

export interface ArticleSchemaInput {
  headline: string
  description: string
  keywords: string[]
  wordCount: number
  meta: Pick<PageMeta, 'author' | 'datePublished' | 'dateModified'>
}

/** schema.org Article. Empty fields are left out rather than written as "". */
export function articleSchema(i: ArticleSchemaInput): Record<string, unknown> {
  const o: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: i.headline.slice(0, 110) // Google's guideline for headline length
  }
  if (i.description.trim()) o.description = i.description.trim()
  if (i.meta.author.trim()) o.author = { '@type': 'Person', name: i.meta.author.trim() }
  if (isIsoDate(i.meta.datePublished)) o.datePublished = i.meta.datePublished
  if (isIsoDate(i.meta.dateModified)) o.dateModified = i.meta.dateModified
  const kws = i.keywords.map((k) => k.trim()).filter(Boolean)
  if (kws.length) o.keywords = kws.join(', ')
  if (i.wordCount > 0) o.wordCount = i.wordCount
  return o
}

export function faqSchema(pairs: FaqPair[]): Record<string, unknown> | null {
  if (pairs.length === 0) return null
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: pairs.map((p) => ({
      '@type': 'Question',
      name: p.question,
      acceptedAnswer: { '@type': 'Answer', text: p.answer }
    }))
  }
}

/** A ready-to-paste <script> tag. "<" is escaped so nothing in the text can close the tag early. */
export function toJsonLdScript(schema: object): string {
  const json = JSON.stringify(schema, null, 2).replace(/</g, '\\u003c')
  return `<script type="application/ld+json">\n${json}\n</script>`
}

export { FAQ_HEADING }
