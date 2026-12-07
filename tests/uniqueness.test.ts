import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import {
  containment,
  jaccard,
  shingles,
  similarSentences,
  uniqueness
} from '../src/core/seo/uniqueness'
import { Library } from '../src/main/db/library'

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
