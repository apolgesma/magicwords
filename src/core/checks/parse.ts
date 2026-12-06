import { CheckError, classifyMessage } from './errors'
import { splitMatched } from './match'
import type {
  DetectLabel,
  DetectSentence,
  DetectionResult,
  PlagiarismMatch,
  PlagiarismResult
} from './types'

/**
 * Reads what the three services send back. Each parser is strict about the shape it needs
 * (a reply that is not what was expected is a "bad-reply" error, never a made-up result)
 * and ignores fields it does not know about, so a service adding fields does not break it.
 */

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v)
  return null
}
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const clampPercent = (n: number): number => Math.max(0, Math.min(100, Math.round(n)))
const stripTags = (s: string): string =>
  s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()

const bad = (what: string): CheckError =>
  new CheckError('bad-reply', `The service sent a reply MagicWords could not read (${what}).`)

// -------------------------------------------------------------------------------- Copyscape

/** The reply to a Copyscape text search made with f=json. */
export function parseCopyscape(raw: unknown, opts: { testMode: boolean }): PlagiarismResult {
  if (!isObj(raw)) throw bad('not an object')
  const err = text(raw.error).trim()
  if (err) throw new CheckError(classifyMessage(err), `Copyscape says: ${err}`)

  const queryWords = num(raw.querywords)
  if (queryWords === null) throw bad('no word count')
  const rawResults =
    raw.result === undefined ? [] : Array.isArray(raw.result) ? raw.result : [raw.result]

  const matches: PlagiarismMatch[] = []
  let anyFull = false
  let maxMin = 0
  for (const r of rawResults) {
    if (!isObj(r)) continue
    const url = text(r.url)
    if (!url) continue
    const pct = num(r.percentmatched)
    const wordsMatched = num(r.wordsmatched)
    const minWords = num(r.minwordsmatched)
    if (pct !== null) anyFull = true
    if (minWords !== null) maxMin = Math.max(maxMin, minWords)
    matches.push({
      url,
      title: stripTags(text(r.title)),
      percent: pct === null ? null : clampPercent(pct),
      words: wordsMatched ?? minWords,
      snippet: stripTags(text(r.textsnippet) || text(r.htmlsnippet)),
      matched: splitMatched(text(r.textmatched))
    })
  }
  matches.sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1) || (b.words ?? 0) - (a.words ?? 0))

  const all = num(raw.allpercentmatched)
  let percentMatched: number
  let approximate = false
  if (all !== null) {
    percentMatched = clampPercent(all)
  } else if (anyFull) {
    percentMatched = Math.max(...matches.map((m) => m.percent ?? 0))
  } else if (matches.length === 0) {
    percentMatched = 0
  } else {
    // only the approximate word counts are known: a lower bound for the biggest single match
    approximate = true
    percentMatched = queryWords > 0 ? clampPercent((maxMin / queryWords) * 100) : 0
  }

  return {
    provider: 'copyscape',
    checkedWords: Math.round(queryWords),
    percentMatched,
    approximate,
    matches,
    costUsd: num(raw.cost),
    credits: null,
    testMode: opts.testMode
  }
}

/** The reply to Copyscape's balance request. */
export function parseCopyscapeBalance(raw: unknown): { usd: number; searchesToday: number | null } {
  if (!isObj(raw)) throw bad('not an object')
  const err = text(raw.error).trim()
  if (err) throw new CheckError(classifyMessage(err), `Copyscape says: ${err}`)
  const usd = num(raw.value)
  if (usd === null) throw bad('no balance')
  return { usd, searchesToday: num(raw.today) }
}

// ---------------------------------------------------------------------------- Originality.ai

/** Sentences scoring at or above this are shown as AI-written. */
export const ORIGINALITY_FLAG_AT = 0.5

/** Originality.ai wraps everything in `results`; accept the same content without the wrapper. */
function originalityBody(raw: unknown): Obj {
  if (!isObj(raw)) throw bad('not an object')
  const err = text(raw.error) || text(raw.message)
  if (err && raw.results === undefined && raw.ai === undefined && raw.plagiarism === undefined)
    throw new CheckError(classifyMessage(err), `Originality.ai says: ${err}`)
  return isObj(raw.results) ? raw.results : raw
}

export function parseOriginalityPlagiarism(raw: unknown): PlagiarismResult {
  const body = originalityBody(raw)
  const p = body.plagiarism
  if (!isObj(p)) throw bad('no plagiarism section')
  const score = num(p.score)
  if (score === null) throw bad('no plagiarism score')

  // one entry per article phrase, each with the pages that contain it; regroup by page
  const byUrl = new Map<string, PlagiarismMatch & { best: number }>()
  const phrases = Array.isArray(p.results) ? p.results : []
  for (const entry of phrases) {
    if (!isObj(entry)) continue
    const phrase = text(entry.phrase)
    for (const page of Array.isArray(entry.results) ? entry.results : []) {
      if (!isObj(page)) continue
      const url = text(page.link)
      if (!url) continue
      const scores = (Array.isArray(page.scores) ? page.scores : []).filter(isObj)
      const top = scores.reduce(
        (best, s) => ((num(s.score) ?? 0) > (num(best?.score) ?? -1) ? s : best),
        undefined as Obj | undefined
      )
      const topScore = num(top?.score) ?? 0
      const cur = byUrl.get(url) ?? {
        url,
        title: stripTags(text(page.title)),
        percent: null,
        words: null,
        snippet: '',
        matched: [],
        best: -1
      }
      if (phrase && !cur.matched.includes(phrase)) cur.matched.push(phrase)
      if (topScore > cur.best) {
        cur.best = topScore
        cur.snippet = stripTags(text(top?.sentence))
      }
      byUrl.set(url, cur)
    }
  }
  const matches = [...byUrl.values()]
    .sort((a, b) => b.matched.length - a.matched.length || b.best - a.best)
    .map(({ best: _best, ...m }) => m)

  const credits = num(isObj(body.credits) ? body.credits.used : null)
  return {
    provider: 'originality',
    checkedWords: 0, // filled in by the caller, which knows what it sent
    percentMatched: clampPercent(score),
    approximate: false,
    matches,
    costUsd: null,
    credits,
    testMode: false
  }
}

function originalityLabel(label: string, flaggedPercent: number): DetectLabel {
  const l = label.toLowerCase()
  if (l === 'human') return 'human'
  if (l === 'ai') return 'ai'
  if (l.includes('mix') || l.includes('assist')) return 'mixed'
  return flaggedPercent >= 50 ? 'ai' : flaggedPercent > 0 ? 'mixed' : 'human'
}

export function parseOriginalityDetection(raw: unknown): DetectionResult {
  const body = originalityBody(raw)
  const ai = body.ai
  if (!isObj(ai)) throw bad('no AI section')
  const sentences: DetectSentence[] = []
  for (const s of Array.isArray(ai.sentences) ? ai.sentences : []) {
    if (!isObj(s)) continue
    const t = text(s.text).trim()
    const score = num(s.ai_score)
    if (!t || score === null) continue
    sentences.push({
      text: t,
      aiScore: Math.max(0, Math.min(1, score)),
      flagged: score >= ORIGINALITY_FLAG_AT,
      masked: false
    })
  }
  if (sentences.length === 0) throw bad('no sentences')
  const flagged = sentences.filter((s) => s.flagged).length
  const flaggedPercent = clampPercent((flagged / sentences.length) * 100)
  const assisted = num(ai.ai_assisted_percent)
  const labelText = text(ai.prediction_label)
  const label = originalityLabel(labelText, flaggedPercent)
  return {
    provider: 'originality',
    label,
    headline:
      `Originality.ai rates this ${labelText || label}` +
      (assisted !== null ? ` (${Math.round(assisted)}% AI-assisted)` : ''),
    confidence: null,
    flaggedPercent,
    sentences,
    credits: num(isObj(body.credits) ? body.credits.used : null)
  }
}

export function parseOriginalityBalance(raw: unknown): { credits: number } {
  if (!isObj(raw)) throw bad('not an object')
  const credits = num(raw.credits)
  if (credits === null) throw bad('no credit balance')
  return { credits }
}

// ------------------------------------------------------------------------------------ GPTZero

const GPTZERO_CLASS: Record<string, DetectLabel> = { human: 'human', ai: 'ai', mixed: 'mixed' }

export function parseGptzero(raw: unknown): DetectionResult {
  if (!isObj(raw)) throw bad('not an object')
  const err = text(raw.error)
  if (err) throw new CheckError(classifyMessage(err), `GPTZero says: ${err}`)
  const docs = raw.documents
  const doc = Array.isArray(docs) ? docs[0] : undefined
  if (!isObj(doc)) throw bad('no document')

  const sentences: DetectSentence[] = []
  for (const s of Array.isArray(doc.sentences) ? doc.sentences : []) {
    if (!isObj(s)) continue
    const t = text(s.sentence).trim()
    const prob = num(s.generated_prob)
    if (!t || prob === null) continue
    const masked = s.should_mask === true
    sentences.push({
      text: t,
      aiScore: Math.max(0, Math.min(1, prob)),
      flagged: !masked && s.highlight_sentence_for_ai === true,
      masked
    })
  }
  const scored = sentences.filter((s) => !s.masked)
  const flagged = scored.filter((s) => s.flagged).length
  const flaggedPercent = scored.length === 0 ? 0 : clampPercent((flagged / scored.length) * 100)

  const predicted = text(doc.predicted_class).toLowerCase()
  const confidence = text(doc.confidence_category).toLowerCase()
  let label: DetectLabel = GPTZERO_CLASS[predicted] ?? 'uncertain'
  if (confidence === 'reject') label = 'uncertain'
  if (!(predicted in GPTZERO_CLASS) && sentences.length === 0) throw bad('no result')

  return {
    provider: 'gptzero',
    label,
    headline: text(doc.result_message) || `GPTZero predicts: ${predicted || 'unknown'}`,
    confidence: confidence || null,
    flaggedPercent,
    sentences,
    credits: null
  }
}

/** GET /v3/usage-stats */
export function parseGptzeroUsage(raw: unknown): { creditsLeft: number | null; plan: string } {
  if (!isObj(raw)) throw bad('not an object')
  const err = text(raw.error)
  if (err) throw new CheckError(classifyMessage(err), `GPTZero says: ${err}`)
  const d = isObj(raw.data) ? raw.data : raw
  return { creditsLeft: num(d.credits_left), plan: text(d.plan) }
}
