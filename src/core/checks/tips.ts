/**
 * Plain advice for a sentence an AI detector flagged.
 *
 * Detectors are guesses and can be wrong, so this is not about getting past one. It points at
 * what makes writing worth reading anyway: real specifics, first-hand experience, examples
 * and sources. Every tip is something the writer adds, never a disguise.
 */

const STOCK_OPENERS =
  /\b(in conclusion|in today'?s (?:fast-paced )?world|it(?:'s| is) (?:important|worth|crucial) to (?:note|remember|understand)|moreover|furthermore|additionally|delve|tapestry|navigate the|game[- ]changer|unlock the|in the realm of|plays? a (?:crucial|vital|pivotal) role)\b/i

const FIRST_PERSON = /\b(i|i'm|i've|i'd|my|me|we|we've|our|us)\b/i
const NUMBER = /\d/
const NAMED = /\s[A-Z][a-zA-Z]{2,}/

export function improvementTips(sentence: string): string[] {
  const tips: string[] = []
  const s = sentence.trim()
  if (STOCK_OPENERS.test(s))
    tips.push('Cut the stock phrase and say the point directly: readers skim past filler.')
  if (!NUMBER.test(s)) tips.push('Add a specific: a number, a date, a measurement or a price.')
  if (!FIRST_PERSON.test(s))
    tips.push('Add your own experience: what you tried, saw or learned (“When I tested…”).')
  if (!NAMED.test(s)) tips.push('Name a real example: a product, place, person or case study.')
  if (s.split(/\s+/).length > 30) tips.push('Split this long sentence in two.')
  tips.push('Add a source for any claim a reader might question, and link to it.')
  return tips.slice(0, 4)
}

/** The same advice for the whole article, shown once above the list. */
export const GENERAL_TIPS: readonly string[] = [
  'Add specifics: real numbers, dates, names and prices.',
  'Add your own experience: what you did, saw or got wrong.',
  'Give examples a reader can picture or try.',
  'Cite sources for claims, and link to them.'
]

export const DETECTOR_WARNING =
  'AI detectors are guesses. They flag human writing too, and miss AI writing. Use this as a prompt to improve the article, never as proof of how it was written.'
