import { candidateLemmas, guessIrregularForm, inflect, type Candidate } from './morphology'
import type {
  CustomSynonymSource,
  Form,
  LookupResult,
  Pos,
  RawGroup,
  SynonymGroup,
  ThesaurusSource
} from './types'

const MAX_SYNONYMS_PER_GROUP = 60

export function normalizeWord(s: string): string {
  return s.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim()
}

function startsUpper(s: string): boolean {
  const c = s.charAt(0)
  return c !== c.toLowerCase()
}

export class Thesaurus {
  constructor(
    private readonly source: ThesaurusSource,
    private readonly custom?: CustomSynonymSource
  ) {}

  /**
   * Synonyms for a word or phrase, grouped by meaning. Handles inflected input:
   * "helps" finds "help" and returns synonyms as "aids", "assists", ...
   */
  lookup(input: string): LookupResult {
    const word = normalizeWord(input)
    if (!word) return { input, groups: [] }
    const wantsCapitals = startsUpper(input.trim()) && !startsUpper(input.trim().toLowerCase())
    const groups: SynonymGroup[] = []

    const customWords = this.custom?.find(word) ?? []
    if (customWords.length > 0) {
      groups.push({
        id: -1,
        source: 'custom',
        pos: '',
        gloss: 'Your custom synonyms',
        lemma: word,
        synonyms: customWords.filter((w) => normalizeWord(w) !== word)
      })
    }

    const seen = new Set<number>()
    for (const cand of this.candidates(word)) {
      for (const raw of this.source.findGroups(cand.lemma)) {
        const allowed = cand.onlyPos ?? posForForm(cand.form)
        if (allowed && !(raw.pos && allowed.includes(raw.pos))) continue
        if (seen.has(raw.id)) continue
        seen.add(raw.id)
        const g = this.toGroup(raw, cand, word, wantsCapitals)
        if (g) groups.push(g)
      }
    }
    return { input, groups }
  }

  /** Dictionary forms to try, best first. Suffix rules only run if nothing else matched. */
  private candidates(word: string): Candidate[] {
    const direct: Candidate[] = []
    if (this.source.findGroups(word).length > 0) direct.push({ lemma: word, form: 'base' })
    for (const e of this.source.findExceptions(word)) {
      direct.push({ lemma: e.lemma, form: guessIrregularForm(word, e.pos), onlyPos: [e.pos] })
    }
    const rules = candidateLemmas(word)
    if (direct.length === 0) return rules
    // The word is itself a dictionary entry ("helping" = a serving of food). It may still be an
    // inflected verb, so also offer verb readings for -ing / -s. Not -ed: "bed" is not "be" + ed.
    const verbReadings = rules
      .filter((c) => (c.form === 'ing' || c.form === 's') && c.lemma.length >= 3)
      .map((c): Candidate => ({ ...c, onlyPos: ['v'] }))
    return [...direct, ...verbReadings]
  }

  private toGroup(
    raw: RawGroup,
    cand: Candidate,
    typed: string,
    wantsCapitals: boolean
  ): SynonymGroup | null {
    const out: string[] = []
    const have = new Set<string>([typed, cand.lemma])
    for (const w of raw.words) {
      const clean = w.replace(/_/g, ' ')
      const key = normalizeWord(clean)
      if (!key || have.has(key)) continue
      if (!wantsCapitals && startsUpper(clean)) continue // skip proper nouns like "Bank of England"
      const inflected = inflectFor(clean, cand.form, raw, this.source)
      if (!inflected) continue
      const ik = normalizeWord(inflected)
      if (have.has(ik)) continue
      have.add(key)
      have.add(ik)
      out.push(wantsCapitals ? capitalize(inflected) : inflected)
      if (out.length >= MAX_SYNONYMS_PER_GROUP) break
    }
    if (out.length === 0) return null
    return {
      id: raw.id,
      source: raw.source,
      pos: raw.pos,
      // Moby has no definitions: say where the words come from, and that they are looser
      gloss:
        raw.gloss || (raw.source === 'moby' ? 'More words (Moby Thesaurus, looser matches)' : ''),
      lemma: cand.lemma,
      synonyms: out
    }
  }
}

/** A past tense or -ing form can only be a verb; -er/-est only an adjective or adverb. */
function posForForm(form: Form): Pos[] | undefined {
  if (form === 'ed' || form === 'ing') return ['v']
  if (form === 'er' || form === 'est') return ['a', 'r']
  if (form === 's') return ['n', 'v']
  return undefined
}

function inflectFor(
  word: string,
  form: Form,
  raw: RawGroup,
  source: ThesaurusSource
): string | null {
  if (form === 'base') return word
  const pos = raw.pos
  const irregular = source.irregularForms(
    word.split(' ')[pos === 'v' ? 0 : word.split(' ').length - 1] as string
  )
  return inflect(word, form, pos, irregular)
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
