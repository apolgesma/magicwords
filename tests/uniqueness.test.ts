import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import Database from 'better-sqlite3'
import {
  containment,
  jaccard,
  shingles,
  similarSentences,
  uniqueness,
  uniquenessReport
} from '../src/core/seo/uniqueness'
import { generateMany, parse, stripSpins } from '@core/spintax'
import { massRewrite } from '../src/main/massRewrite'
import { Library } from '../src/main/db/library'
import { Services } from '../src/main/services'

const ORIGINAL =
  'The quick brown fox jumps over the lazy dog near the old river bank every single morning before breakfast.'

describe('shingles and similarity', () => {
  it('cuts text into overlapping word runs, ignoring case and punctuation', () => {
    expect(shingles('A b c d e f g').size).toBe(3) // 7 words, runs of 5
    expect(shingles('A, B! c d e f g')).toEqual(shingles('a b c d e f g'))
    expect(shingles('one two').size).toBe(1) // shorter than k: one run
    expect(shingles('').size).toBe(0)
  })

  it('compares sets', () => {
    const a = shingles('one two three four five six')
    expect(jaccard(a, a)).toBe(1)
    expect(containment(a, a)).toBe(1)
    expect(containment(new Set(), a)).toBe(0)
    expect(jaccard(new Set(), new Set())).toBe(1)
  })

  it('measures how much of a version is new', () => {
    expect(uniqueness(ORIGINAL, ORIGINAL)).toBe(0)
    expect(uniqueness('completely different words in every position here today', ORIGINAL)).toBe(
      100
    )
    // one changed word in the middle breaks the runs that contain it
    const oneWord = ORIGINAL.replace('lazy', 'sleepy')
    const u = uniqueness(oneWord, ORIGINAL)
    expect(u).toBeGreaterThan(20)
    expect(u).toBeLessThan(60)
    // changing more words makes it more unique
    const more = ORIGINAL.replace('lazy', 'sleepy')
      .replace('old', 'muddy')
      .replace('quick', 'speedy')
      .replace('every', 'each')
    expect(uniqueness(more, ORIGINAL)).toBeGreaterThan(u)
    expect(uniqueness('', ORIGINAL)).toBe(100)
  })

  it('finds sentences that repeat the reference', () => {
    const ref = 'The old farmer fed the hungry chickens at dawn. Rain fell all night.'
    const version =
      'The old farmer fed the hungry chickens at dawn. Meanwhile the sun climbed over a quiet field.'
    const found = similarSentences(version, ref)
    expect(found.map((s) => s.text)).toEqual(['The old farmer fed the hungry chickens at dawn.'])
    expect(version.slice(found[0]?.from, found[0]?.to)).toBe(found[0]?.text)
    expect(similarSentences('Short one.', 'Short one.')).toEqual([]) // too short to judge
  })
})

describe('uniquenessReport', () => {
  const versions = [
    ORIGINAL,
    ORIGINAL.replace('lazy', 'sleepy'),
    'A slow green turtle crawls under the tall wooden fence beside the shady garden each evening.'
  ]

  it('summarises how different the versions are', () => {
    const r = uniquenessReport(ORIGINAL, versions)
    expect(r.versions).toBe(3)
    expect(r.lowest).toBe(0)
    expect(r.average).toBeGreaterThan(30)
    // only the identical copy is below 30%; one changed word breaks 5 of the 15 word runs (33%)
    expect(r.tooSimilarToOriginal).toEqual([0])
    expect(
      uniquenessReport(ORIGINAL, versions, { minUniqueness: 50 }).tooSimilarToOriginal
    ).toEqual([0, 1])
    expect(r.pairwiseLimitedTo).toBeNull()
  })

  it('finds alike pairs of versions', () => {
    const r = uniquenessReport(ORIGINAL, [ORIGINAL, ORIGINAL, versions[2] as string], {
      pairThreshold: 0.85
    })
    expect(r.similarPairs.count).toBe(1)
    expect(r.similarPairs.examples[0]).toMatchObject({ a: 0, b: 1, similarity: 1 })
  })

  it('finds versions that repeat a saved article', () => {
    const r = uniquenessReport(ORIGINAL, versions, {
      library: [
        { name: 'Old post', text: `Intro. ${versions[2]} Outro.` },
        { name: 'Unrelated', text: 'Nothing in common with the others at all, sorry.' }
      ]
    })
    expect(r.libraryMatches.map((m) => [m.version, m.article])).toEqual([[2, 'Old post']])
  })

  it('limits pairwise work for large batches', () => {
    const many = Array.from(
      { length: 30 },
      (_, i) => `Version number ${i} says something different about topic ${i} entirely.`
    )
    expect(uniquenessReport('x', many, { maxPairwise: 10 }).pairwiseLimitedTo).toBe(10)
  })

  it('handles no versions', () => {
    expect(uniquenessReport(ORIGINAL, [])).toMatchObject({ versions: 0, average: 0, lowest: 0 })
  })

  it('stays fast: 500 versions of a long article', () => {
    const para = Array.from({ length: 60 }, () => '{one|two|three|four} word{s|z} and').join(' ')
    const orig = stripSpins(para)
    const vs = generateMany(parse(para).nodes, 500, { seed: 1 }).versions
    const t = Date.now()
    const r = uniquenessReport(orig, vs)
    expect(r.versions).toBe(500)
    expect(Date.now() - t).toBeLessThan(8000)
  })
})

describe('accept rule in generateMany', () => {
  it('only returns versions that pass the rule', () => {
    const nodes = parse('{a|b|c|d} {e|f|g|h}').nodes
    const r = generateMany(nodes, 20, { seed: 1, accept: (v) => v.startsWith('a') })
    expect(r.versions).toHaveLength(4)
    expect(r.versions.every((v) => v.startsWith('a'))).toBe(true)
    expect(r.exhausted).toBe(true)
  })
  it('works together with required phrases on large spaces', () => {
    const big = Array.from({ length: 20 }, () => '{red widgets|blue things}').join(' ')
    const r = generateMany(parse(big).nodes, 5, {
      seed: 1,
      required: ['widgets'],
      accept: (v) => v.length > 0
    })
    expect(r.versions).toHaveLength(5)
  })
})

describe('massRewrite with keyword and uniqueness rules', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mw-p3-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const spun =
    'The {quick|fast} brown fox {jumps|leaps} over the {lazy|sleepy} dog and then {runs|hurries} along the {old|ancient} river bank today.'

  it('includes a report of how different the versions are', async () => {
    const r = await massRewrite({
      text: spun,
      count: 10,
      dir,
      pattern: 'a-{n}.txt',
      title: 't',
      seed: 1
    })
    expect(r.report?.versions).toBe(10)
    expect(r.report?.average).toBeGreaterThan(0)
  })

  it('enforces a minimum difference from the original', async () => {
    const r = await massRewrite({
      text: spun,
      count: 10,
      dir,
      pattern: 'b-{n}.txt',
      title: 't',
      seed: 1,
      minUniqueness: 40
    })
    const original = stripSpins(spun)
    expect(r.written.length).toBeGreaterThan(0)
    for (const f of r.written)
      expect(uniqueness(readFileSync(f, 'utf8'), original)).toBeGreaterThanOrEqual(40)
    expect(r.report?.tooSimilarToOriginal).toEqual([])
  })

  it('says so when the rule leaves fewer versions than requested', async () => {
    const r = await massRewrite({
      text: spun,
      count: 32,
      dir,
      pattern: 'c-{n}.txt',
      title: 't',
      seed: 1,
      minUniqueness: 70
    })
    expect(r.exhausted).toBe(true)
    expect(r.generated).toBeLessThan(32)
  })

  it('compares with saved articles', async () => {
    const saved =
      'The quick brown fox jumps over the lazy dog and then runs along the old river bank today.'
    const r = await massRewrite({
      text: spun,
      count: 3,
      dir,
      pattern: 'd-{n}.txt',
      title: 't',
      seed: 1,
      library: [{ name: 'Saved copy', text: saved }]
    })
    expect(r.report?.libraryMatches.some((m) => m.article === 'Saved copy')).toBe(true)
  })

  it('reports the real number requested for CSV templates, and keeps required keywords', async () => {
    const data = { columns: ['n'], rows: [{ n: 'A' }, { n: 'B' }], incompleteRows: 0 }
    const r = await massRewrite({
      text: 'Buy [n] {red widgets|blue things|green gizmos}.',
      count: 3,
      dir,
      pattern: 'e-{n}.txt',
      title: 't',
      required: ['widgets'],
      template: { data, mode: 'sets' }
    })
    expect(r.requested).toBe(6) // 2 rows x 3 rounds
    expect(r.exhausted).toBe(false) // only one spin keeps "widgets", reused for every row
    expect(r.written.every((f) => readFileSync(f, 'utf8').includes('widgets'))).toBe(true)
    expect(r.report).toBeUndefined()
  })

  it('never invents versions that break a required keyword (templates)', async () => {
    const data = { columns: ['n'], rows: [{ n: 'A' }], incompleteRows: 0 }
    const r = await massRewrite({
      text: 'Buy [n] {blue things|green gizmos}.',
      count: 2,
      dir,
      pattern: 'f-{n}.txt',
      title: 't',
      required: ['widgets'],
      template: { data, mode: 'sets' }
    })
    expect(r.generated).toBe(0)
    expect(r.written).toEqual([])
    expect(r.exhausted).toBe(true)
  })
})

describe('library: page details and keywords', () => {
  let lib: Library
  beforeEach(() => {
    lib = new Library(':memory:')
  })
  afterEach(() => lib.close())

  it('keeps page details with the article', () => {
    const p = lib.createProject('P')
    const a = lib.createArticle(p.id, 'T', 'x', { metaDescription: 'About tea', author: 'Jane' })
    expect(lib.getArticle(a.id)?.meta).toMatchObject({
      metaDescription: 'About tea',
      author: 'Jane',
      metaTitle: ''
    })
    lib.updateArticle(a.id, { content: 'y', meta: { datePublished: '2026-01-02' } })
    expect(lib.getArticle(a.id)?.meta).toMatchObject({
      author: 'Jane',
      datePublished: '2026-01-02'
    })
    lib.updateArticle(a.id, { title: 'T2' }) // untouched details survive
    expect(lib.getArticle(a.id)?.meta.author).toBe('Jane')
  })

  it('lists articles without content or details', () => {
    const p = lib.createProject('P')
    lib.createArticle(p.id, 'T', 'secret body', { author: 'Jane' })
    const [s] = lib.listArticles(p.id)
    expect(s).toBeDefined()
    expect('content' in (s as object)).toBe(false)
    expect('meta' in (s as object)).toBe(false)
  })

  it('upgrades an older database and gives old articles empty details', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mw-up-'))
    try {
      const path = join(dir, 'old.db')
      const first = new Library(path)
      const p = first.createProject('Old')
      first.createArticle(p.id, 'Legacy', 'text')
      first.close()
      // turn it back into a version-2 database (no meta column)
      const raw = new Database(path)
      raw.exec('ALTER TABLE articles DROP COLUMN meta')
      raw.exec('DROP TABLE ai_usage') // added by version 4
      raw.exec('DROP TRIGGER trg_article_checks') // added by version 5
      raw.exec('DROP TABLE check_runs')
      raw.pragma('user_version = 2')
      raw.close()
      const upgraded = new Library(path)
      expect(upgraded.db.pragma('user_version', { simple: true })).toBe(5)
      const [s] = upgraded.listArticles(p.id)
      expect(upgraded.getArticle((s as { id: number }).id)?.meta).toMatchObject({
        author: '',
        metaTitle: ''
      })
      upgraded.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('has one main keyword that replaces the last one', () => {
    const p = lib.createProject('P')
    lib.setMainKeyword(p.id, 'herbal tea')
    lib.addKeyword(p.id, 'secondary', 'green tea')
    lib.addKeyword(p.id, 'secondary', 'tea bags')
    expect(lib.targetKeywords(p.id)).toEqual({
      main: 'herbal tea',
      secondary: ['green tea', 'tea bags']
    })
    lib.setMainKeyword(p.id, 'Green Tea') // promoted from secondary
    expect(lib.targetKeywords(p.id)).toEqual({ main: 'Green Tea', secondary: ['tea bags'] })
    lib.setMainKeyword(p.id, '')
    expect(lib.targetKeywords(p.id).main).toBe('')
  })

  it('keeps keywords of different projects apart', () => {
    const a = lib.createProject('A')
    const b = lib.createProject('B')
    lib.setMainKeyword(a.id, 'alpha')
    lib.setMainKeyword(b.id, 'beta')
    expect(lib.targetKeywords(a.id).main).toBe('alpha')
    expect(lib.targetKeywords(b.id).main).toBe('beta')
  })
})

const resources = resolve(import.meta.dirname, '../resources')
describe.skipIf(!existsSync(join(resources, 'thesaurus.db')))(
  'Services: what a rewrite must keep',
  () => {
    let userData: string
    let s: Services
    beforeEach(() => {
      userData = mkdtempSync(join(tmpdir(), 'mw-svc-'))
      s = new Services({
        resourcesDir: resources,
        userDataDir: userData,
        appVersion: 't',
        electronVersion: 't'
      })
    })
    afterEach(() => {
      s.close()
      rmSync(userData, { recursive: true, force: true })
    })

    it('requires protected words and the main and secondary keywords that occur in the article', () => {
      const p = s.library.createProject('P')
      s.library.addKeyword(p.id, 'protected', 'AcmeCorp')
      s.library.addKeyword(0, 'protected', 'Global Brand')
      s.library.setMainKeyword(p.id, 'herbal tea')
      s.library.addKeyword(p.id, 'secondary', 'green tea')
      s.library.addKeyword(p.id, 'secondary', 'not in the text')
      const text = 'AcmeCorp makes {herbal tea|a drink} and green tea for Global Brand.'
      expect(s.requiredPhrases(text, p.id).sort()).toEqual([
        'AcmeCorp',
        'Global Brand',
        'green tea',
        'herbal tea'
      ])
      expect(s.requiredPhrases('Nothing relevant.', p.id)).toEqual([])
    })

    it('offers the saved articles of a project as plain text', () => {
      const p = s.library.createProject('P')
      s.library.createArticle(p.id, 'First', 'A {big|large} dog.')
      expect(s.libraryTexts(p.id)).toEqual([{ name: 'First', text: 'A big dog.' }])
    })
  }
)
