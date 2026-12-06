/**
 * Reading what Claude sends back. Replies are text, so they can be wrapped in chatter, put in
 * code fences, or be slightly malformed. Each parser is forgiving about packaging and strict
 * about content: anything that does not fit the expected shape is rejected, never guessed at.
 */

export class AiParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AiParseError'
  }
}

/** The first complete {...} or [...] in the text, parsed. Handles ```json fences and trailing commas. */
export function extractJson(text: string): unknown {
  const body = text.replace(/```(?:json|JSON)?/g, '')
  const start = body.search(/[{[]/)
  if (start < 0) throw new AiParseError('The reply did not contain any JSON.')
  const open = body[start] as string
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let inString = false
  for (let i = start; i < body.length; i++) {
    const c = body[i] as string
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
    } else if (c === '"') inString = true
    else if (c === open) depth++
    else if (c === close && --depth === 0) {
      const raw = body.slice(start, i + 1)
      try {
        return JSON.parse(raw)
      } catch {
        try {
          return JSON.parse(raw.replace(/,\s*([}\]])/g, '$1'))
        } catch {
          throw new AiParseError('The reply contained JSON that could not be read.')
        }
      }
    }
  }
  throw new AiParseError('The reply was cut off before the JSON was complete.')
}

/** Text inside <tag>...</tag>; if the tags are missing, the whole reply without code fences. */
export function extractTagged(text: string, tag: string): string {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i').exec(text)
  if (m) return (m[1] as string).trim()
  const open = new RegExp(`<${tag}>`, 'i').exec(text)
  if (open) return text.slice(open.index + open[0].length).trim() // closing tag lost to a cut-off
  return text.replace(/^```[a-z]*\n?|\n?```$/gi, '').trim()
}

function obj(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v))
    throw new AiParseError(`Expected ${what}.`)
  return v as Record<string, unknown>
}

function text(v: unknown, max = 2000): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

function textList(v: unknown, maxItems: number, maxLen = 300): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const x of v) {
    const t = text(x, maxLen)
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase())
      out.push(t)
    }
    if (out.length >= maxItems) break
  }
  return out
}

/** Either {"key": [...]} or a bare array. */
function listFrom(json: unknown, key: string): unknown {
  return Array.isArray(json) ? json : obj(json, 'an object')[key]
}

// ---------------------------------------------------------------------------- synonyms

export function parseSynonyms(reply: string): string[] {
  const list = textList(listFrom(extractJson(reply), 'synonyms'), 12, 80)
  if (list.length === 0) throw new AiParseError('No synonyms came back.')
  return list
}

// ------------------------------------------------------------------------------ titles

export function parseTitles(reply: string): string[] {
  const list = textList(listFrom(extractJson(reply), 'titles'), 10, 160)
  if (list.length === 0) throw new AiParseError('No titles came back.')
  return list
}

// ----------------------------------------------------------------------------- outline

export interface OutlineSection {
  heading: string
  points: string[]
}

export function parseOutline(reply: string): OutlineSection[] {
  const raw = listFrom(extractJson(reply), 'sections')
  if (!Array.isArray(raw)) throw new AiParseError('The outline had no sections.')
  const sections: OutlineSection[] = []
  for (const s of raw) {
    const o = obj(s, 'a section')
    const heading = text(o.heading, 160).replace(/^#+\s*/, '')
    if (!heading) continue
    sections.push({ heading, points: textList(o.points, 8, 240) })
  }
  if (sections.length === 0) throw new AiParseError('The outline had no usable sections.')
  return sections.slice(0, 14)
}

// ------------------------------------------------------------------------ spin proposals

export interface SpinItem {
  original: string
  alternatives: string[]
}

export function parseSpinItems(reply: string): SpinItem[] {
  const raw = listFrom(extractJson(reply), 'spins')
  if (!Array.isArray(raw)) throw new AiParseError('No spin suggestions came back.')
  const items: SpinItem[] = []
  for (const s of raw) {
    if (typeof s !== 'object' || s === null) continue
    const o = s as Record<string, unknown>
    // keep the original exactly as given (it is matched against the article character for character)
    const original = typeof o.original === 'string' ? o.original.trim() : ''
    const alternatives = textList(o.alternatives, 6, 200)
    if (original && alternatives.length > 0) items.push({ original, alternatives })
  }
  return items
}

// --------------------------------------------------------------------------- meta + FAQ

export interface FaqEntry {
  question: string
  answer: string
}

export interface MetaResult {
  metaTitle: string
  metaDescription: string
  faq: FaqEntry[]
}

export function parseMeta(reply: string): MetaResult {
  const o = obj(extractJson(reply), 'an object')
  const metaTitle = text(o.metaTitle ?? o.meta_title, 200)
  const metaDescription = text(o.metaDescription ?? o.meta_description, 400)
  if (!metaTitle || !metaDescription)
    throw new AiParseError('The title tag or description was missing.')
  const faq: FaqEntry[] = []
  if (Array.isArray(o.faq)) {
    for (const f of o.faq) {
      if (typeof f !== 'object' || f === null) continue
      const e = f as Record<string, unknown>
      const question = text(e.question ?? e.q, 240)
      const answer = text(e.answer ?? e.a, 1200)
      if (question && answer)
        faq.push({ question: question.endsWith('?') ? question : `${question}?`, answer })
    }
  }
  return { metaTitle, metaDescription, faq: faq.slice(0, 8) }
}

// ----------------------------------------------------------------------- keyword research

export type Intent = 'informational' | 'commercial' | 'transactional' | 'navigational'

export interface KeywordGroup {
  topic: string
  intent: Intent
  keywords: string[]
}

export interface ResearchResult {
  groups: KeywordGroup[]
  questions: string[]
  related: string[]
}

const INTENTS: readonly Intent[] = ['informational', 'commercial', 'transactional', 'navigational']

export function parseResearch(reply: string): ResearchResult {
  const o = obj(extractJson(reply), 'an object')
  const groups: KeywordGroup[] = []
  if (Array.isArray(o.groups)) {
    for (const g of o.groups) {
      if (typeof g !== 'object' || g === null) continue
      const e = g as Record<string, unknown>
      const topic = text(e.topic, 120)
      const keywords = textList(e.keywords, 20, 120)
      const intentRaw = text(e.intent, 40).toLowerCase()
      const intent = INTENTS.find((i) => intentRaw.startsWith(i.slice(0, 5))) ?? 'informational'
      if (topic && keywords.length > 0) groups.push({ topic, intent, keywords })
    }
  }
  const questions = textList(o.questions, 25, 200)
  const related = textList(o.related, 30, 120)
  if (groups.length === 0 && questions.length === 0 && related.length === 0) {
    throw new AiParseError('No keyword ideas came back.')
  }
  return { groups: groups.slice(0, 10), questions, related }
}

// ------------------------------------------------------------------------------ phrases

export interface PhraseIdea {
  phrase: string
  alternatives: string[]
}

/**
 * Phrases and their alternatives. Anything that would break spin syntax ({ } |), repeats the
 * phrase, or is too long to be a phrase is dropped, as are entries left with no alternatives.
 */
export function parsePhrases(reply: string): PhraseIdea[] {
  const o = obj(extractJson(reply), 'an object')
  const out: PhraseIdea[] = []
  const seen = new Set<string>()
  const usable = (s: string): boolean =>
    s.length > 0 && s.length <= 80 && !/[{}|\\\n]/.test(s) && s.split(' ').length <= 8
  if (Array.isArray(o.phrases)) {
    for (const e of o.phrases) {
      if (typeof e !== 'object' || e === null) continue
      const r = e as Record<string, unknown>
      const phrase = text(r.phrase, 120)
      const key = phrase.toLowerCase()
      if (!usable(phrase) || seen.has(key)) continue
      const alternatives = textList(r.alternatives, 8, 120)
        .filter(usable)
        .filter((a) => a.toLowerCase() !== key)
      if (alternatives.length === 0) continue
      seen.add(key)
      out.push({ phrase, alternatives })
      if (out.length >= 200) break
    }
  }
  if (out.length === 0) throw new AiParseError('No usable phrases came back.')
  return out
}

// ------------------------------------------------------------------------------- review

export interface ReviewFinding {
  /** text copied from the article that the finding is about */
  excerpt: string
  problem: string
  suggestion: string
  /** a ready replacement for the excerpt, when one makes sense */
  rewrite?: string
}

export interface ReviewResult {
  summary: string
  findings: ReviewFinding[]
  gaps: string[]
}

export function parseReview(reply: string): ReviewResult {
  const o = obj(extractJson(reply), 'an object')
  const findings: ReviewFinding[] = []
  if (Array.isArray(o.findings)) {
    for (const f of o.findings) {
      if (typeof f !== 'object' || f === null) continue
      const e = f as Record<string, unknown>
      const excerpt = typeof e.excerpt === 'string' ? e.excerpt.trim().slice(0, 600) : ''
      const problem = text(e.problem, 500)
      const suggestion = text(e.suggestion, 700)
      const rewrite = typeof e.rewrite === 'string' ? e.rewrite.trim().slice(0, 2000) : ''
      if (problem && (suggestion || rewrite)) {
        findings.push({ excerpt, problem, suggestion, ...(rewrite ? { rewrite } : {}) })
      }
    }
  }
  return {
    summary: text(o.summary, 800),
    findings: findings.slice(0, 15),
    gaps: textList(o.gaps, 10, 240)
  }
}

// ------------------------------------------------------------------------------ pictures

export interface ImagePromptResult {
  prompt: string
  query: string
  alt: string
}

export function parseImagePrompt(reply: string): ImagePromptResult {
  const o = obj(extractJson(reply), 'an object')
  const prompt = text(o.prompt, 1500)
  const query = text(o.query, 80)
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const alt = text(o.alt, 200)
    .replace(/[[\]{}|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!prompt) throw new AiParseError('No picture description came back.')
  return { prompt, query, alt }
}
