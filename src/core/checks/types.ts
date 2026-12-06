/**
 * Shared shapes for the paid checks: web plagiarism and AI detection.
 * Everything here is plain data so it can cross from the main process to the page.
 */

export type CheckProvider = 'copyscape' | 'originality' | 'gptzero'
export type PlagiarismProvider = 'copyscape' | 'originality'
export type DetectProvider = 'originality' | 'gptzero'
export type CheckKind = 'plagiarism' | 'detect'

export const PLAGIARISM_PROVIDERS: readonly PlagiarismProvider[] = ['copyscape', 'originality']
export const DETECT_PROVIDERS: readonly DetectProvider[] = ['originality', 'gptzero']
export const ALL_PROVIDERS: readonly CheckProvider[] = ['copyscape', 'originality', 'gptzero']

export const PROVIDER_NAMES: Record<CheckProvider, string> = {
  copyscape: 'Copyscape',
  originality: 'Originality.ai',
  gptzero: 'GPTZero'
}

export function isProvider(v: unknown): v is CheckProvider {
  return typeof v === 'string' && (ALL_PROVIDERS as readonly string[]).includes(v)
}

/** A page on the web that shares wording with the article. */
export interface PlagiarismMatch {
  url: string
  title: string
  /** share of the article that matches this page (0-100), when the service says */
  percent: number | null
  /** number of matching words, when the service says */
  words: number | null
  /** a short quote from the page */
  snippet: string
  /** pieces of the article's text that match, for highlighting */
  matched: string[]
}

export interface PlagiarismResult {
  provider: PlagiarismProvider
  /** words that were checked */
  checkedWords: number
  /** share of the article found elsewhere on the web, 0-100 */
  percentMatched: number
  /** true when the percentage is a rough figure (the service gave only a lower bound) */
  approximate: boolean
  matches: PlagiarismMatch[]
  /** what it cost, when the service tells us */
  costUsd: number | null
  credits: number | null
  /** the check ran in test mode: the result is about a sample page, not your article */
  testMode: boolean
}

export type DetectLabel = 'human' | 'mixed' | 'ai' | 'uncertain'

export interface DetectSentence {
  text: string
  /** 0-1, how likely the service thinks this sentence is AI-written */
  aiScore: number
  /** the service would highlight it as AI-written */
  flagged: boolean
  /** left out of the scoring (headings, references, code) */
  masked: boolean
}

export interface DetectionResult {
  provider: DetectProvider
  label: DetectLabel
  /** the service's own summary of the document */
  headline: string
  /** how sure the service says it is ("high", "medium", "low"), if it says */
  confidence: string | null
  /** share of the scored sentences that are flagged, 0-100 */
  flaggedPercent: number
  sentences: DetectSentence[]
  credits: number | null
}

/** What was sent and when, so a saved result can be compared with the current text. */
export interface CheckStamp {
  /** ISO time */
  at: string
  /** hash of the text that was checked */
  hash: string
}

export type SavedPlagiarism = { stamp: CheckStamp; text: string; result: PlagiarismResult }
export type SavedDetection = { stamp: CheckStamp; text: string; result: DetectionResult }

/** A fast, stable hash of the checked text (FNV-1a, 32 bit), to tell whether it has changed. */
export function textHash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0') + ':' + text.length
}
