import type { Form, Pos } from './types'

export interface Candidate {
  lemma: string
  form: Form
  /** only accept dictionary groups with one of these parts of speech */
  onlyPos?: Pos[]
}

const VOWEL = /[aeiou]/
const DOUBLED_END = /([^aeiou])\1$/

/**
 * Possible dictionary forms of an inflected word, by simple suffix rules.
 * The caller must check each candidate against the dictionary; nothing here is guaranteed.
 * For phrases the rules are tried on the first and the last word.
 */
export function candidateLemmas(input: string): Candidate[] {
  const parts = input.split(' ')
  if (parts.length === 1) return wordCandidates(input)
  const out: Candidate[] = []
  const last = parts.length - 1
  for (const idx of [0, last]) {
    for (const c of wordCandidates(parts[idx] as string)) {
      if (c.form === 'base') continue
      const copy = [...parts]
      copy[idx] = c.lemma
      out.push({ lemma: copy.join(' '), form: c.form })
    }
  }
  return out
}

function wordCandidates(w: string): Candidate[] {
  const out: Candidate[] = []
  const add = (lemma: string, form: Form): void => {
    if (lemma.length >= 2 && lemma !== w && !out.some((o) => o.lemma === lemma && o.form === form))
      out.push({ lemma, form })
  }
  // plural nouns / third-person verbs
  if (w.endsWith('ies') && w.length > 4) add(w.slice(0, -3) + 'y', 's')
  if (/(s|x|z|ch|sh)es$/.test(w)) add(w.slice(0, -2), 's')
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is'))
    add(w.slice(0, -1), 's')
  if (w.endsWith('men')) add(w.slice(0, -3) + 'man', 's')
  // past tense / participle
  if (w.endsWith('ied') && w.length > 4) add(w.slice(0, -3) + 'y', 'ed')
  if (w.endsWith('ed')) {
    add(w.slice(0, -2), 'ed')
    add(w.slice(0, -1), 'ed')
    if (DOUBLED_END.test(w.slice(0, -2))) add(w.slice(0, -3), 'ed')
  }
  // -ing
  if (w.endsWith('ying') && w.length >= 5) add(w.slice(0, -4) + 'ie', 'ing')
  if (w.endsWith('ing') && w.length > 4) {
    add(w.slice(0, -3), 'ing')
    add(w.slice(0, -3) + 'e', 'ing')
    if (DOUBLED_END.test(w.slice(0, -3))) add(w.slice(0, -4), 'ing')
  }
  // comparative / superlative
  for (const [suffix, form] of [
    ['er', 'er'],
    ['est', 'est']
  ] as const) {
    if (!w.endsWith(suffix) || w.length < suffix.length + 3) continue
    const stem = w.slice(0, -suffix.length)
    if (stem.endsWith('i')) add(stem.slice(0, -1) + 'y', form)
    add(stem, form)
    add(stem + 'e', form)
    if (DOUBLED_END.test(stem)) add(stem.slice(0, -1), form)
  }
  return out
}

/** Guess which form an irregular word is, from its spelling and part of speech. */
export function guessIrregularForm(word: string, pos: Pos): Form {
  if (pos === 'n') return 's'
  if (pos === 'v') {
    if (word.endsWith('ing')) return 'ing'
    if (word.endsWith('s')) return 's'
    return 'ed'
  }
  if (pos === 'a' || pos === 'r') return /st$/.test(word) ? 'est' : 'er'
  return 'base'
}

function vowelGroups(w: string): number {
  // a final silent "e" is not a syllable ("nice" = 1), but "-le" after a consonant is ("simple" = 2)
  const base = /[^aeiou]le$/.test(w) ? w : w.replace(/e$/, '')
  return (base.match(/[aeiouy]+/g) ?? []).length
}

/** consonant-vowel-consonant words of one syllable double their last letter: run -> running */
function doublesFinalConsonant(w: string): boolean {
  if (/^[^aeiou]*qu[aeiou][^aeiouwxy]$/.test(w)) return true
  return /^[^aeiou]*[aeiou][^aeiouwxy]$/.test(w) && w.length >= 3 && VOWEL.test(w)
}

/** Regular inflection of a single word. Returns null if no safe regular form exists. */
export function inflectRegular(w: string, form: Form): string | null {
  if (form === 'base') return w
  const endsConsonantY = /[^aeiou]y$/.test(w)
  switch (form) {
    case 's':
      if (/(s|x|z|ch|sh)$/.test(w)) return w + 'es'
      if (endsConsonantY) return w.slice(0, -1) + 'ies'
      return w + 's'
    case 'ed':
      if (w.endsWith('e')) return w + 'd'
      if (endsConsonantY) return w.slice(0, -1) + 'ied'
      if (doublesFinalConsonant(w)) return w + w.slice(-1) + 'ed'
      return w + 'ed'
    case 'ing':
      if (w.endsWith('ie')) return w.slice(0, -2) + 'ying'
      if (w.endsWith('e') && !/(ee|ye|oe)$/.test(w)) return w.slice(0, -1) + 'ing'
      if (doublesFinalConsonant(w)) return w + w.slice(-1) + 'ing'
      return w + 'ing'
    case 'er':
    case 'est': {
      const syl = vowelGroups(w)
      if (syl >= 3 || (syl === 2 && !/(y|le|er|ow)$/.test(w))) return null // "more/most X" territory
      const suf = form === 'er' ? 'er' : 'est'
      if (w.endsWith('e')) return w + suf.slice(1)
      if (endsConsonantY) return w.slice(0, -1) + 'i' + suf
      if (doublesFinalConsonant(w)) return w + w.slice(-1) + suf
      return w + suf
    }
  }
}

/**
 * Inflect a dictionary word or phrase. Verbs inflect their first word ("take care" ->
 * "takes care"); everything else inflects the last word ("ice cream" -> "ice creams").
 * `irregular` lists known irregular forms of the whole word (from the exception lists).
 */
export function inflect(
  phrase: string,
  form: Form,
  pos: Pos | '',
  irregular: Array<{ pos: Pos; form: string }> = []
): string | null {
  if (form === 'base') return phrase
  const parts = phrase.split(' ')
  const idx = pos === 'v' ? 0 : parts.length - 1
  const word = parts[idx] as string
  const result = inflectWord(word, form, pos, irregular)
  if (result === null) return null
  parts[idx] = result
  return parts.join(' ')
}

function inflectWord(
  word: string,
  form: Form,
  pos: Pos | '',
  irregular: Array<{ pos: Pos; form: string }>
): string | null {
  const own = irregular.filter((i) => !pos || i.pos === pos).map((i) => i.form)
  if (own.length > 0) {
    let pick: string[]
    if (form === 'ing') pick = own.filter((f) => f.endsWith('ing'))
    else if (form === 's') pick = own.filter((f) => (pos === 'v' ? f.endsWith('s') : true))
    else if (form === 'est') pick = own.filter((f) => /st$/.test(f))
    else if (form === 'er') pick = own.filter((f) => /er$/.test(f) || !/st$/.test(f))
    else pick = own.filter((f) => !f.endsWith('ing') && !f.endsWith('s')) // 'ed'
    if (pick.length === 1) return pick[0] as string
    if (pick.length > 1) return form === 'ed' ? null : (pick[0] as string)
  }
  return inflectRegular(word, form)
}
