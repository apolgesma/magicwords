import { beforeAll, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  Thesaurus,
  candidateLemmas,
  inflect,
  inflectRegular,
  type ThesaurusSource
} from '@core/thesaurus'
import { SqliteThesaurusSource } from '../src/main/db/thesaurusSource'

describe('inflectRegular', () => {
  it.each([
    ['help', 's', 'helps'],
    ['pass', 's', 'passes'],
    ['carry', 's', 'carries'],
    ['play', 's', 'plays'],
    ['use', 'ed', 'used'],
    ['carry', 'ed', 'carried'],
    ['stop', 'ed', 'stopped'],
    ['visit', 'ed', 'visited'],
    ['wait', 'ed', 'waited'],
    ['help', 'ed', 'helped'],
    ['make', 'ing', 'making'],
    ['run', 'ing', 'running'],
    ['see', 'ing', 'seeing'],
    ['die', 'ing', 'dying'],
    ['visit', 'ing', 'visiting'],
    ['big', 'er', 'bigger'],
    ['happy', 'est', 'happiest'],
    ['nice', 'er', 'nicer']
  ] as const)('%s + %s = %s', (word, form, expected) => {
    expect(inflectRegular(word, form)).toBe(expected)
  })

  it('refuses comparatives for long adjectives', () => {
    expect(inflectRegular('beautiful', 'er')).toBeNull()
    expect(inflectRegular('intelligent', 'est')).toBeNull()
  })
})

describe('inflect with irregular forms', () => {
  it('uses the irregular past tense when it is unambiguous', () => {
    expect(inflect('go', 'ed', 'v', [{ pos: 'v', form: 'went' }])).toBe('went')
  })
  it('drops the word when past tense is ambiguous', () => {
    const forms = [
      { pos: 'v' as const, form: 'broke' },
      { pos: 'v' as const, form: 'broken' }
    ]
    expect(inflect('break', 'ed', 'v', forms)).toBeNull()
  })
  it('uses irregular -ing forms and 3rd person forms', () => {
    expect(inflect('die', 'ing', 'v', [{ pos: 'v', form: 'dying' }])).toBe('dying')
    expect(inflect('have', 's', 'v', [{ pos: 'v', form: 'has' }])).toBe('has')
  })
  it('inflects the first word of a verb phrase and the last of a noun phrase', () => {
    expect(inflect('take care', 's', 'v')).toBe('takes care')
    expect(inflect('ice cream', 's', 'n')).toBe('ice creams')
  })
})

describe('candidateLemmas', () => {
  const lemmas = (w: string): string[] => candidateLemmas(w).map((c) => `${c.lemma}:${c.form}`)
  it('finds likely base forms', () => {
    expect(lemmas('helps')).toContain('help:s')
    expect(lemmas('studies')).toContain('study:s')
    expect(lemmas('boxes')).toContain('box:s')
    expect(lemmas('stopped')).toContain('stop:ed')
    expect(lemmas('using')).toContain('use:ing')
    expect(lemmas('running')).toContain('run:ing')
    expect(lemmas('dying')).toContain('die:ing')
    expect(lemmas('happier')).toContain('happy:er')
    expect(lemmas('bigger')).toContain('big:er')
  })
  it('applies rules to the first and last word of a phrase', () => {
    expect(lemmas('takes care')).toContain('take care:s')
    expect(lemmas('ice creams')).toContain('ice cream:s')
  })
})

/** Tiny fake dictionary so lookup logic can be tested without the real database. */
const fake: ThesaurusSource = {
  findGroups: (lemma) =>
    ({
      help: [
        {
          id: 1,
          source: 'wordnet' as const,
          pos: 'v' as const,
          gloss: 'give assistance',
          words: ['help', 'aid', 'assist', 'Helper Bot']
        }
      ],
      run: [
        {
          id: 2,
          source: 'wordnet' as const,
          pos: 'v' as const,
          gloss: 'move fast',
          words: ['run', 'sprint', 'flee']
        }
      ],
      bed: [
        {
          id: 3,
          source: 'wordnet' as const,
          pos: 'n' as const,
          gloss: 'furniture',
          words: ['bed', 'cot']
        }
      ],
      be: [
        {
          id: 4,
          source: 'wordnet' as const,
          pos: 'v' as const,
          gloss: 'exist',
          words: ['be', 'exist']
        }
      ]
    })[lemma] ?? [],
  findExceptions: (form) => (form === 'ran' ? [{ pos: 'v' as const, lemma: 'run' }] : []),
  irregularForms: (lemma) =>
    lemma === 'flee'
      ? [{ pos: 'v' as const, form: 'fled' }]
      : lemma === 'run'
        ? [{ pos: 'v' as const, form: 'ran' }]
        : []
}

describe('Thesaurus.lookup (fake source)', () => {
  const t = new Thesaurus(fake)

  it('returns synonyms for a base form, without the word itself or proper nouns', () => {
    const r = t.lookup('help')
    expect(r.groups).toHaveLength(1)
    expect(r.groups[0]?.synonyms).toEqual(['aid', 'assist'])
  })

  it('inflects synonyms to match the typed word', () => {
    expect(t.lookup('helps').groups[0]?.synonyms).toEqual(['aids', 'assists'])
    expect(t.lookup('helped').groups[0]?.synonyms).toEqual(['aided', 'assisted'])
    expect(t.lookup('helping').groups[0]?.synonyms).toEqual(['aiding', 'assisting'])
  })

  it('handles irregular input and irregular synonyms', () => {
    const r = t.lookup('ran')
    expect(r.groups[0]?.lemma).toBe('run')
    expect(r.groups[0]?.synonyms).toEqual(['sprinted', 'fled'])
  })

  it('does not treat "bed" as the past tense of "be"', () => {
    const r = t.lookup('bed')
    expect(r.groups).toHaveLength(1)
    expect(r.groups[0]?.synonyms).toEqual(['cot'])
  })

  it('keeps a leading capital', () => {
    expect(t.lookup('Help').groups[0]?.synonyms).toEqual(['Aid', 'Assist', 'Helper Bot'])
  })

  it('returns nothing for unknown words and empty input', () => {
    expect(t.lookup('zzzz').groups).toEqual([])
    expect(t.lookup('   ').groups).toEqual([])
  })

  it('puts custom synonyms first', () => {
    const c = new Thesaurus(fake, { find: (w) => (w === 'help' ? ['lend a hand', 'help'] : []) })
    const r = c.lookup('help')
    expect(r.groups[0]?.source).toBe('custom')
    expect(r.groups[0]?.synonyms).toEqual(['lend a hand'])
    expect(r.groups).toHaveLength(2)
  })
})

const dbPath = resolve(import.meta.dirname, '../resources/thesaurus.db')

describe.skipIf(!existsSync(dbPath))('Thesaurus with the real WordNet database', () => {
  let src: SqliteThesaurusSource
  let t: Thesaurus
  beforeAll(() => {
    src = new SqliteThesaurusSource(dbPath)
    t = new Thesaurus(src)
  })

  const all = (word: string): string[] => t.lookup(word).groups.flatMap((g) => g.synonyms)

  it('has the expected metadata', () => {
    expect(src.info().wordnet).toBe('3.1')
  })

  it('finds synonyms for common words, grouped by meaning', () => {
    const r = t.lookup('help')
    expect(r.groups.length).toBeGreaterThan(2)
    expect(all('help')).toEqual(expect.arrayContaining(['aid', 'assist']))
    expect(r.groups.every((g) => g.gloss.length > 0)).toBe(true)
  })

  it('finds synonyms for inflected words and returns them inflected', () => {
    expect(all('helps')).toEqual(expect.arrayContaining(['aids', 'assists']))
    expect(all('helping')).toEqual(expect.arrayContaining(['aiding', 'assisting']))
    expect(all('ran').length).toBeGreaterThan(0)
    expect(all('children')).toEqual(expect.arrayContaining(['kids']))
  })

  it('finds multi-word entries', () => {
    expect(all('take care').length).toBeGreaterThan(0)
    expect(all('ice cream').length).toBeGreaterThan(0)
  })

  it('does not mangle ordinary nouns that look inflected', () => {
    const r = t.lookup('bed')
    expect(r.groups.flatMap((g) => g.synonyms)).toContain('bottom')
    expect(r.groups.every((g) => g.lemma === 'bed')).toBe(true) // never "be" + "-ed"
    expect(t.lookup('seed').groups.every((g) => g.lemma === 'seed')).toBe(true)
  })

  it('answers quickly', () => {
    const words = [
      'good',
      'bad',
      'make',
      'big',
      'quick',
      'house',
      'happy',
      'say',
      'walk',
      'important'
    ]
    const start = Date.now()
    for (let i = 0; i < 200; i++) t.lookup(words[i % words.length] as string)
    expect(Date.now() - start).toBeLessThan(1500)
  })
})
