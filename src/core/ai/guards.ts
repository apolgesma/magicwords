import { containsPhrase } from '../text/phrases'
import { wordList } from '../text/readability'
import type { EditAction } from './prompts'

/** Protected phrases that occur in `original` but are missing from `result`. */
export function missingProtected(
  original: string,
  result: string,
  protectedPhrases: string[]
): string[] {
  return protectedPhrases
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((p) => containsPhrase(original, p) && !containsPhrase(result, p))
}

export interface EditCheck {
  /** the result must not be used: ask again or discard */
  problems: string[]
  /** the result is usable but the user should look twice */
  warnings: string[]
}

/** How long the result should be compared with the original, as a ratio of word counts. */
const LENGTH: Record<EditAction, [number, number]> = {
  paraphrase: [0.6, 1.5],
  simplify: [0.6, 1.6],
  tone: [0.6, 1.5],
  expand: [1.15, 3.5],
  shorten: [0.15, 0.85]
}

export function checkEdit(
  original: string,
  result: string,
  action: EditAction,
  protectedPhrases: string[] = []
): EditCheck {
  const problems: string[] = []
  const warnings: string[] = []
  if (!result.trim()) {
    return { problems: ['The AI returned no text.'], warnings }
  }
  const missing = missingProtected(original, result, protectedPhrases)
  if (missing.length > 0) {
    problems.push(
      `It dropped ${missing.length === 1 ? 'a word' : 'words'} on your Keep exact list: ${missing.map((m) => `"${m}"`).join(', ')}.`
    )
  }
  const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase()
  if (norm(original) === norm(result)) problems.push('The text came back unchanged.')

  const before = wordList(original).length
  const after = wordList(result).length
  if (before >= 8) {
    const ratio = after / before
    const [min, max] = LENGTH[action]
    if (ratio < min || ratio > max) {
      warnings.push(
        `The length changed from ${before} to ${after} words, which is not what “${action}” usually gives.`
      )
    }
  }
  return { problems, warnings }
}
