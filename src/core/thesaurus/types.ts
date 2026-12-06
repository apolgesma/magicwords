export type Pos = 'n' | 'v' | 'a' | 'r'
/** How a word is inflected relative to its dictionary form. */
export type Form = 'base' | 's' | 'ed' | 'ing' | 'er' | 'est'

/** A group of words with the same meaning, as stored in the database. */
export interface RawGroup {
  id: number
  source: 'wordnet' | 'moby'
  pos: Pos | ''
  /** short definition of this sense (WordNet only) */
  gloss: string
  words: string[]
}

/** Where the thesaurus data comes from (SQLite in the app, an in-memory fake in tests). */
export interface ThesaurusSource {
  /** Groups that contain `lemma`, most common sense first. */
  findGroups(lemma: string): RawGroup[]
  /** Irregular forms: "ran" -> [{pos:'v', lemma:'run'}] */
  findExceptions(form: string): Array<{ pos: Pos; lemma: string }>
  /** Irregular forms of a lemma: "run" -> [{pos:'v', form:'ran'}] */
  irregularForms(lemma: string): Array<{ pos: Pos; form: string }>
}

/** User-defined synonyms, searched before the built-in thesaurus. */
export interface CustomSynonymSource {
  find(word: string): string[]
}

/** One meaning of the looked-up word with its synonyms, ready to show or insert. */
export interface SynonymGroup {
  id: number
  source: 'wordnet' | 'moby' | 'custom'
  pos: Pos | ''
  gloss: string
  /** dictionary form that matched, e.g. "run" for "ran" */
  lemma: string
  /** synonyms already inflected to match the looked-up word, best first */
  synonyms: string[]
}

export interface LookupResult {
  input: string
  groups: SynonymGroup[]
}
