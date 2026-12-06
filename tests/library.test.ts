import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { GLOBAL, Library } from '../src/main/db/library'
import { Thesaurus } from '@core/thesaurus'
import { TokenMatcher } from '@core/tokens'

let lib: Library
beforeEach(() => {
  lib = new Library(':memory:')
})
afterEach(() => lib.close())

describe('migrations', () => {
  it('creates the schema and records the version', () => {
    expect(lib.db.pragma('user_version', { simple: true })).toBe(5)
  })

  it('is safe to open twice and keeps data', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mw-'))
    try {
      const path = join(dir, 'lib.db')
      const a = new Library(path)
      a.createProject('Keep me')
      a.close()
      const b = new Library(path)
      expect(b.listProjects().map((p) => p.name)).toEqual(['Keep me'])
      b.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuses a database from a newer version of the app', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mw-'))
    try {
      const path = join(dir, 'future.db')
      const raw = new Database(path)
      raw.pragma('user_version = 99')
      raw.close()
      expect(() => new Library(path)).toThrow(/newer version/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('projects and articles', () => {
  it('creates, lists, renames and deletes projects', () => {
    const p = lib.createProject('  Dog blog  ', 'notes')
    expect(p.name).toBe('Dog blog')
    lib.updateProject(p.id, { name: 'Pet blog' })
    expect(lib.getProject(p.id)?.name).toBe('Pet blog')
    expect(lib.getProject(p.id)?.notes).toBe('notes')
    lib.deleteProject(p.id)
    expect(lib.listProjects()).toEqual([])
  })

  it('stores articles and updates them', () => {
    const p = lib.createProject('P')
    const a = lib.createArticle(p.id, 'First', 'The {big|large} dog')
    expect(lib.listArticles(p.id)).toHaveLength(1)
    expect('content' in (lib.listArticles(p.id)[0] as object)).toBe(false)
    lib.updateArticle(a.id, { content: 'changed' })
    expect(lib.getArticle(a.id)?.content).toBe('changed')
    expect(lib.getArticle(a.id)?.title).toBe('First')
  })

  it('stores generated versions and returns them in order', () => {
    const p = lib.createProject('P')
    const a = lib.createArticle(p.id, 'A', 'x')
    lib.addVersions(a.id, 'Version', ['one', 'two', 'three'])
    expect(lib.listVersions(a.id).map((v) => [v.label, v.content])).toEqual([
      ['Version 1', 'one'],
      ['Version 2', 'two'],
      ['Version 3', 'three']
    ])
  })

  it('deleting a project removes its articles, versions and keywords', () => {
    const p = lib.createProject('P')
    const keep = lib.createProject('Keep')
    const a = lib.createArticle(p.id, 'A', 'x')
    lib.addVersion(a.id, 'v', 'x')
    lib.addKeyword(p.id, 'protected', 'acme')
    lib.addKeyword(keep.id, 'protected', 'other')
    lib.addKeyword(GLOBAL, 'protected', 'global')
    lib.deleteProject(p.id)
    const count = (t: string): number =>
      (lib.db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n
    expect(count('articles')).toBe(0)
    expect(count('article_versions')).toBe(0)
    expect(lib.protectedFor(keep.id).sort()).toEqual(['global', 'other'])
    expect(lib.listKeywords(p.id)).toEqual([])
  })
})

describe('keywords', () => {
  it('ignores duplicates case-insensitively', () => {
    const p = lib.createProject('P')
    expect(lib.addKeyword(p.id, 'target', 'Red Widgets')).toBe(true)
    expect(lib.addKeyword(p.id, 'target', 'red widgets')).toBe(false)
    expect(lib.addKeyword(p.id, 'secondary', 'red widgets')).toBe(true)
    expect(lib.addKeyword(p.id, 'target', '   ')).toBe(false)
    expect(lib.listKeywords(p.id, 'target')).toHaveLength(1)
  })

  it('combines global and project protected words', () => {
    const p = lib.createProject('P')
    lib.addKeyword(GLOBAL, 'protected', 'AcmeCorp')
    lib.addKeyword(p.id, 'protected', 'red widgets')
    lib.addKeyword(p.id, 'target', 'not protected')
    expect(lib.protectedFor(p.id)).toEqual(['AcmeCorp', 'red widgets'])
    expect(lib.protectedFor(999)).toEqual(['AcmeCorp'])
  })

  it('removes a keyword by id', () => {
    const p = lib.createProject('P')
    lib.addKeyword(p.id, 'target', 'x')
    const k = lib.listKeywords(p.id)[0]
    lib.removeKeyword(k?.id as number)
    expect(lib.listKeywords(p.id)).toEqual([])
  })
})

describe('tokens', () => {
  it('adds, merges and deletes', () => {
    expect(lib.upsertToken({ phrase: 'help', alternatives: ['aid', 'assist'] })).toBe('added')
    expect(lib.upsertToken({ phrase: 'HELP', alternatives: ['aid', 'support'] })).toBe('updated')
    expect(lib.upsertToken({ phrase: 'help', alternatives: ['aid'] })).toBe('skipped')
    expect(lib.getToken('help')?.alternatives).toEqual(['aid', 'assist', 'support'])
    lib.deleteToken('help')
    expect(lib.tokenCount()).toBe(0)
  })

  it('setToken replaces the alternatives', () => {
    lib.upsertToken({ phrase: 'help', alternatives: ['aid', 'assist'] })
    lib.setToken('help', ['support'])
    expect(lib.getToken('help')?.alternatives).toEqual(['support'])
  })

  it('imports and exports MAR token files', () => {
    const r = lib.importTokens('help|aid|assist\nbig|large\nbroken\nhelp|support\n')
    expect(r).toEqual({ added: 2, updated: 0, skipped: 1 })
    // the second "help" line is merged by the parser, so a re-import only updates
    const again = lib.importTokens('help|brand new\nbig|large')
    expect(again).toEqual({ added: 0, updated: 1, skipped: 1 })
    const exported = lib.exportTokens()
    const other = new Library(':memory:')
    other.importTokens(exported)
    expect(other.allTokens()).toEqual(lib.allTokens())
    other.close()
  })

  it('feeds the token matcher', () => {
    lib.importTokens('help|aid|assist')
    const m = new TokenMatcher(lib.allTokens())
    expect(m.apply('I help').text).toBe('I {help|aid|assist}')
  })

  it('imports 30,000 tokens in a reasonable time', () => {
    const lines = Array.from(
      { length: 30000 },
      (_, i) => `phrase number ${i}|alt a ${i}|alt b ${i}`
    )
    const t = Date.now()
    const r = lib.importTokens(lines.join('\n'))
    expect(r.added).toBe(30000)
    expect(Date.now() - t).toBeLessThan(5000)
  })
})

describe('custom synonyms', () => {
  it('stores and merges synonyms and exposes them to the thesaurus', () => {
    expect(lib.addCustomSynonyms('widget', ['gizmo', 'gadget'])).toBe('added')
    expect(lib.addCustomSynonyms('Widget', ['gadget', 'doohickey'])).toBe('updated')
    expect(lib.addCustomSynonyms('widget', ['gizmo'])).toBe('skipped')
    const src = lib.customSource()
    expect(src.find('widget')).toEqual(['gizmo', 'gadget', 'doohickey'])
    expect(src.find('nothing')).toEqual([])

    const t = new Thesaurus(
      { findGroups: () => [], findExceptions: () => [], irregularForms: () => [] },
      src
    )
    const r = t.lookup('widget')
    expect(r.groups[0]?.source).toBe('custom')
    expect(r.groups[0]?.synonyms).toEqual(['gizmo', 'gadget', 'doohickey'])
  })

  it('imports, exports, deletes and clears', () => {
    expect(lib.importCustomSynonyms('widget|gizmo|gadget\nthing|object')).toEqual({
      added: 2,
      updated: 0,
      skipped: 0
    })
    expect(lib.exportCustomSynonyms()).toContain('widget|gizmo|gadget')
    lib.deleteCustomSynonyms('thing')
    expect(lib.listCustomSynonyms()).toHaveLength(1)
    lib.clearCustomSynonyms()
    expect(lib.listCustomSynonyms()).toEqual([])
  })
})

describe('settings', () => {
  it('reads and writes', () => {
    expect(lib.getSetting('theme')).toBeUndefined()
    lib.setSetting('theme', 'dark')
    lib.setSetting('theme', 'light')
    expect(lib.getSetting('theme')).toBe('light')
  })
})

describe('search, recent files and the user dictionary', () => {
  it('searches tokens by phrase or alternative, with paging', () => {
    lib.importTokens('help|aid|assist\nhelpful|useful\nbig|large\nhuge|enormous|large')
    expect(lib.searchTokens('', 10, 0).total).toBe(4)
    const r = lib.searchTokens('help', 10, 0)
    expect(r.items.map((t) => t.phrase)).toEqual(['help', 'helpful'])
    expect(lib.searchTokens('large', 10, 0).items.map((t) => t.phrase)).toEqual(['big', 'huge'])
    expect(lib.searchTokens('', 2, 2).items.map((t) => t.phrase)).toEqual(['helpful', 'huge'])
    expect(lib.searchTokens('', 2, 0).total).toBe(4)
  })

  it('treats % and _ in a search as plain characters', () => {
    lib.importTokens('100%|percent\na_b|x\nacb|y')
    expect(lib.searchTokens('100%', 10, 0).items.map((t) => t.phrase)).toEqual(['100%'])
    expect(lib.searchTokens('a_b', 10, 0).items.map((t) => t.phrase)).toEqual(['a_b'])
  })

  it('searches custom synonyms', () => {
    lib.importCustomSynonyms('widget|gizmo\nthing|object')
    expect(lib.searchCustomSynonyms('giz', 10, 0).items).toEqual([
      { phrase: 'widget', alternatives: ['gizmo'] }
    ])
  })

  it('keeps ten recent files, newest first, without duplicates', () => {
    for (let i = 0; i < 12; i++) lib.pushRecentFile(`/f${i}.txt`)
    lib.pushRecentFile('/f5.txt')
    const r = lib.recentFiles()
    expect(r).toHaveLength(10)
    expect(r[0]).toBe('/f5.txt')
    expect(r.filter((p) => p === '/f5.txt')).toHaveLength(1)
  })

  it('survives a corrupt recent-files setting', () => {
    lib.setSetting('recent_files', '{not json')
    expect(lib.recentFiles()).toEqual([])
  })

  it('stores user dictionary words once, ignoring case', () => {
    lib.addUserWord('Kubernetes')
    lib.addUserWord('kubernetes')
    lib.addUserWord('  ')
    expect(lib.userWords()).toEqual(['Kubernetes'])
    lib.removeUserWord('kubernetes')
    expect(lib.userWords()).toEqual([])
  })
})
