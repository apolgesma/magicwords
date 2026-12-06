import { PROVIDER_NAMES, type CheckKind, type CheckProvider } from './types'

/**
 * What a check will cost, worked out before anything is sent.
 *
 * Copyscape publishes its price, so that figure is exact for the search itself. Originality.ai
 * charges credits by the word. GPTZero counts credits its own way and does not publish a
 * per-word figure in its API reference, so for it we say so instead of guessing.
 */
export interface CheckEstimate {
  provider: CheckProvider
  words: number
  /** dollars, or null when the service does not state a price per word */
  usd: number | null
  /** credits, or null when not counted in credits or not known */
  credits: number | null
  /** one line to show next to the Run button */
  text: string
  /** fine print */
  note: string
}

/** Copyscape: 3 cents for the first 200 words, plus 1 cent per further 100 words or part of 100. */
export function copyscapeSearchCost(words: number): number {
  const w = Math.max(0, Math.floor(words))
  return Math.round((0.03 + 0.01 * Math.ceil(Math.max(0, w - 200) / 100)) * 100) / 100
}

/** Originality.ai: 1 credit for every 100 words or part of 100. */
export function originalityCredits(words: number): number {
  return Math.max(1, Math.ceil(Math.max(0, words) / 100))
}

const usd = (n: number): string => `$${n.toFixed(2)}`

export function estimateCheck(
  kind: CheckKind,
  provider: CheckProvider,
  words: number,
  opts: { maxSpendUsd?: number; testMode?: boolean } = {}
): CheckEstimate {
  const name = PROVIDER_NAMES[provider]
  if (provider === 'copyscape') {
    if (opts.testMode) {
      return {
        provider,
        words,
        usd: 0,
        credits: null,
        text: 'Free (Copyscape test mode)',
        note: 'Test mode checks a sample page instead of your article, so it only proves the connection works.'
      }
    }
    const base = copyscapeSearchCost(words)
    const limit = opts.maxSpendUsd && opts.maxSpendUsd > 0 ? opts.maxSpendUsd : 0
    return {
      provider,
      words,
      usd: base,
      credits: null,
      text: `${name}: about ${usd(base)} or a little more`,
      note:
        `The search itself costs ${usd(base)} for ${words.toLocaleString()} words. Copyscape also compares ` +
        `the top matches in full, which can add a few cents; the exact cost is shown afterwards.` +
        (limit > 0
          ? ` You will never be charged more than your limit of ${usd(limit)} per check.`
          : '')
    }
  }
  if (provider === 'originality') {
    const c = originalityCredits(words)
    return {
      provider,
      words,
      usd: null,
      credits: c,
      text: `${name}: about ${c} credit${c === 1 ? '' : 's'}`,
      note: `Originality.ai counts 1 credit per 100 words for a ${kind === 'detect' ? 'AI-detection' : 'plagiarism'} scan. What a credit costs depends on your plan; the exact figure is shown afterwards.`
    }
  }
  return {
    provider,
    words,
    usd: null,
    credits: null,
    text: `${name}: uses credits from your GPTZero plan`,
    note: `GPTZero counts credits its own way and does not publish a price per word, so the cost cannot be shown in advance. Your remaining credits are shown in Paid checks settings.`
  }
}
