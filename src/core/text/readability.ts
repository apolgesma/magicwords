/** Words too common to count as an article's own vocabulary. */
export const STOP_WORDS = new Set(
  (
    'a an the and or but nor so yet of to in on at by for with from as into onto over under up down out off ' +
    'is are was were be been being am do does did have has had will would shall should can could may might must ' +
    'it its this that these those there here he she they we you i me my your our their his her him them us ' +
    'not no yes if then than too very also just only'
  ).split(' ')
)

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu

export function wordList(text: string): string[] {
  return text.match(WORD) ?? []
}

export interface SentenceRange {
  from: number
  to: number
  text: string
}

const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'e.g',
  'i.e',
  'no',
  'fig',
  'inc',
  'ltd',
  'co',
  'u.s',
  'a.m',
  'p.m'
])

/**
 * Split text into sentences, with their positions. Handles abbreviations ("Dr. Smith"),
 * initials, decimals ("3.5") and line breaks (each list item and heading is its own sentence).
 */
export function sentenceRanges(text: string): SentenceRange[] {
  const out: SentenceRange[] = []
  let start = 0
  const push = (end: number): void => {
    let a = start
    let b = end
    while (a < b && /\s/.test(text[a] as string)) a++
    while (b > a && /\s/.test(text[b - 1] as string)) b--
    if (b > a && /[\p{L}\p{N}]/u.test(text.slice(a, b)))
      out.push({ from: a, to: b, text: text.slice(a, b) })
    start = end
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string
    if (c === '\n') {
      push(i)
    } else if (c === '.' || c === '!' || c === '?') {
      let j = i
      while (j + 1 < text.length && /[.!?]/.test(text[j + 1] as string)) j++
      while (j + 1 < text.length && /["')\]”’]/.test(text[j + 1] as string)) j++
      const next = text[j + 1]
      const after = text.slice(j + 1).match(/^\s*(\S)/)?.[1]
      const atEnd = next === undefined || /\s/.test(next)
      if (atEnd && (after === undefined || /[\p{Lu}\p{N}"'([“]/u.test(after) || c !== '.')) {
        const word = (/(\S+)$/.exec(text.slice(start, i))?.[1] ?? '')
          .toLowerCase()
          .replace(/^[("'[]+/, '')
        const isAbbrev =
          c === '.' &&
          (ABBREVIATIONS.has(word) ||
            /^\p{L}$/u.test(word) ||
            (/^\d+$/.test(word) && after !== undefined && /\d/.test(after)))
        if (!isAbbrev) push(j + 1)
      }
      i = j
    }
  }
  push(text.length)
  return out
}

/** Rough syllable count for English words. Good enough for reading-ease scores. */
export function countSyllables(word: string): number {
  let w = word.toLowerCase().replace(/[^a-z]/g, '')
  if (w.length === 0) return 0
  if (w.length <= 3) return 1
  w = w.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, '').replace(/^y/, '')
  const groups = w.match(/[aeiouy]+/g)
  return Math.max(1, groups?.length ?? 1)
}

export interface Readability {
  words: number
  sentences: number
  syllables: number
  avgSentenceLength: number
  /** Flesch reading ease: 0 (very hard) to ~100 (very easy) */
  ease: number
  /** Flesch-Kincaid US school grade */
  grade: number
  label: string
}

export function easeLabel(ease: number): string {
  if (ease >= 90) return 'very easy'
  if (ease >= 80) return 'easy'
  if (ease >= 70) return 'fairly easy'
  if (ease >= 60) return 'plain English'
  if (ease >= 50) return 'fairly difficult'
  if (ease >= 30) return 'difficult'
  return 'very difficult'
}

export function readability(text: string): Readability {
  const sentences = sentenceRanges(text)
  const words = wordList(text)
  const syllables = words.reduce((n, w) => n + countSyllables(w), 0)
  const w = words.length
  const s = Math.max(1, sentences.length)
  if (w === 0) {
    return {
      words: 0,
      sentences: 0,
      syllables: 0,
      avgSentenceLength: 0,
      ease: 0,
      grade: 0,
      label: ''
    }
  }
  const ease = 206.835 - 1.015 * (w / s) - 84.6 * (syllables / w)
  const grade = 0.39 * (w / s) + 11.8 * (syllables / w) - 15.59
  const rounded = Math.round(ease * 10) / 10
  return {
    words: w,
    sentences: sentences.length,
    syllables,
    avgSentenceLength: Math.round((w / s) * 10) / 10,
    ease: rounded,
    grade: Math.round(grade * 10) / 10,
    label: easeLabel(rounded)
  }
}

// ----------------------------------------------------------------------- passive voice

const BE = '(?:am|is|are|was|were|be|been|being|get|gets|got|gotten)'
const IRREGULAR =
  'known|made|done|seen|given|taken|written|built|found|shown|held|told|kept|brought|bought|caught|taught|thought|sold|set|put|cut|hit|read|chosen|broken|spoken|driven|eaten|forgotten|hidden|stolen|worn|won|lost|sent|paid|led|met|drawn|grown|thrown|begun|sung|run'
const PASSIVE = new RegExp(
  `\\b${BE}\\s+(?:(?:\\w+ly|not|also|often|always|never|already|still|just)\\s+)*(?:\\w{3,}ed|${IRREGULAR})\\b`,
  'i'
)
/** Participles that are normally adjectives, not a passive verb: "is tired", "was excited". */
const ADJECTIVAL = new Set(
  'tired excited interested worried married pleased surprised scared bored confused concerned convinced prepared supposed finished limited advanced experienced skilled talented gifted talented united mixed crowded relaxed exhausted satisfied disappointed determined educated organized organised dedicated committed qualified'.split(
    ' '
  )
)

export function isPassive(sentence: string): boolean {
  const m = PASSIVE.exec(sentence)
  if (!m) return false
  const last = (m[0].split(/\s+/).pop() ?? '').toLowerCase()
  return !ADJECTIVAL.has(last)
}

export function passiveSentences(sentences: SentenceRange[]): SentenceRange[] {
  return sentences.filter((s) => isPassive(s.text))
}

// -------------------------------------------------------------------------- overused words

const COMMON = new Set(
  (
    'that this with have from they will your what when there their would about which these other into than then them also more some just like been were such ' +
    'being could should very much many most only over after before because while where here every each both made make makes using used uses use way ways ' +
    'things thing really still even well need needs get gets going want wants take takes come comes know known good best better'
  ).split(' ')
)

export interface OverusedWord {
  word: string
  count: number
  /** share of all words, 0-100 */
  percent: number
}

/** Words that make up an unusually large share of the text (excluding common words and the keywords). */
export function overusedWords(
  text: string,
  opts: { keywords?: string[]; minCount?: number; minPercent?: number } = {}
): OverusedWord[] {
  const words = wordList(text).map((w) => w.toLowerCase().replace(/’/g, "'"))
  const total = words.length
  if (total < 100) return []
  const skip = new Set(
    (opts.keywords ?? []).flatMap((k) => wordList(k).map((w) => w.toLowerCase()))
  )
  const counts = new Map<string, number>()
  for (const w of words) {
    if (w.length < 4 || STOP_WORDS.has(w) || COMMON.has(w) || skip.has(w) || /^\d/.test(w)) continue
    counts.set(w, (counts.get(w) ?? 0) + 1)
  }
  const minCount = opts.minCount ?? 6
  const minPercent = opts.minPercent ?? 3
  return [...counts.entries()]
    .map(([word, count]) => ({ word, count, percent: Math.round((count / total) * 1000) / 10 }))
    .filter((w) => w.count >= minCount && w.percent >= minPercent)
    .sort((a, b) => b.count - a.count)
}
