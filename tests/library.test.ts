import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { GLOBAL, Library } from '../src/main/db/library'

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
    const a = lib.createArticle(p.id, 'First', 'The big dog')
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

  it('deletes one version and keeps only the newest when pruning', () => {
    const p = lib.createProject('P')
    const a = lib.createArticle(p.id, 'A', 'x')
    const other = lib.createArticle(p.id, 'B', 'y')
    lib.addVersions(a.id, 'Version', ['one', 'two', 'three', 'four'])
    lib.addVersion(other.id, 'Other', 'kept')
    const [first] = lib.listVersions(a.id)
    lib.deleteVersion(first?.id as number)
    expect(lib.listVersions(a.id).map((v) => v.content)).toEqual(['two', 'three', 'four'])
    lib.pruneVersions(a.id, 2)
    expect(lib.listVersions(a.id).map((v) => v.content)).toEqual(['three', 'four'])
    expect(lib.listVersions(other.id).map((v) => v.content)).toEqual(['kept'])
  })

  it('turns old spintax into plain wording once, keeping the spun text as a version', () => {
    const p = lib.createProject('P')
    const spun = lib.createArticle(p.id, 'Spun', 'A {big|large} dog.')
    const plain = lib.createArticle(p.id, 'Plain', 'Code { x } here.')
    lib.setSetting('spintax_flattened', '') // as if made by an older version
    expect(lib.flattenOldSpintax()).toBe(1)
    expect(lib.getArticle(spun.id)?.content).toBe('A big dog.')
    expect(lib.getArticle(plain.id)?.content).toBe('Code { x } here.')
    expect(lib.listVersions(spun.id).map((v) => v.content)).toEqual(['A {big|large} dog.'])
    expect(lib.listVersions(plain.id)).toEqual([])
    lib.updateArticle(spun.id, { content: 'Now {a|b} on purpose' })
    expect(lib.flattenOldSpintax()).toBe(0)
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

describe('settings', () => {
  it('reads and writes', () => {
    expect(lib.getSetting('theme')).toBeUndefined()
    lib.setSetting('theme', 'dark')
    lib.setSetting('theme', 'light')
    expect(lib.getSetting('theme')).toBe('light')
  })
})

describe('search, recent files and the user dictionary', () => {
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
