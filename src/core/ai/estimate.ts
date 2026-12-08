import { costOf, type ModelId } from './models'

/**
 * Cost estimates shown BEFORE anything is sent. They are deliberately approximate:
 * token counts are guessed from the text length, and the model may think for a while before it
 * answers (thinking is billed as output). The "high" figure is a safe ceiling to budget with.
 */

/** About 3.5 characters per token for English prose on current Claude tokenizers (conservative). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5)
}

/** Words to tokens (a word is about 1.4 tokens). */
export function wordsToTokens(words: number): number {
  return Math.ceil(words * 1.4)
}

export interface CallEstimate {
  model: ModelId
  inputTokens: number
  outputTokens: number
}

export interface CostRange {
  low: number
  expected: number
  high: number
}

/** Output is the uncertain part: low = answer only, high = answer plus a lot of thinking. */
export function estimateCost(calls: CallEstimate[]): CostRange {
  let low = 0
  let expected = 0
  let high = 0
  for (const c of calls) {
    low += costOf(
      { input: c.inputTokens, output: c.outputTokens * 0.8, cacheRead: 0, cacheWrite: 0 },
      c.model
    )
    expected += costOf(
      { input: c.inputTokens, output: c.outputTokens * 1.4, cacheRead: 0, cacheWrite: 0 },
      c.model
    )
    high += costOf(
      { input: c.inputTokens, output: c.outputTokens * 2.5, cacheRead: 0, cacheWrite: 0 },
      c.model
    )
  }
  return { low, expected, high }
}

export interface ArticlePlan {
  /** target length in words */
  words: number
  /** number of body sections in the outline (the intro and the closing are extra) */
  sections: number
  /** prompt text added to every request, such as custom instructions (in tokens) */
  extraInputTokens?: number
}

export interface ModelChoice {
  quality: ModelId
  fast: ModelId
}

/** Every call needed to write one article from a keyword, in order. */
export function articleCalls(
  plan: ArticlePlan,
  models: ModelChoice,
  opts: { pickTitle: boolean } = { pickTitle: true }
): CallEstimate[] {
  const calls: CallEstimate[] = []
  if (opts.pickTitle) calls.push({ model: models.fast, inputTokens: 500, outputTokens: 250 })
  calls.push({ model: models.quality, inputTokens: 700, outputTokens: 120 * plan.sections + 150 })
  const parts = plan.sections + 1 // intro + sections
  const wordsPerPart = Math.max(60, Math.round(plan.words / parts))
  let written = 0
  for (let i = 0; i < parts; i++) {
    calls.push({
      model: models.quality,
      inputTokens: 900 + 120 * plan.sections + written,
      outputTokens: wordsToTokens(wordsPerPart)
    })
    written += wordsToTokens(wordsPerPart)
  }
  calls.push({ model: models.fast, inputTokens: written + 300, outputTokens: 600 })
  const extra = plan.extraInputTokens ?? 0
  return extra ? calls.map((c) => ({ ...c, inputTokens: c.inputTokens + extra })) : calls
}

export function estimateArticle(
  plan: ArticlePlan,
  models: ModelChoice,
  opts?: { pickTitle: boolean }
): CostRange {
  return estimateCost(articleCalls(plan, models, opts))
}

/** Sections for an article of this length: about one per 170 words, between 3 and 9. */
export function sectionsForWords(words: number): number {
  return Math.max(3, Math.min(9, Math.round(words / 170)))
}
