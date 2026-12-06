import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildFileName, sanitizeFileName } from '@core/text/filename'
import { parseTemplateCsv, stripSpins, validate } from '@core/spintax'
import { FileError, readArticleFile } from '../src/main/files'
import { massRewrite } from '../src/main/massRewrite'
import { SpellService } from '../src/main/spell'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mw-test-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('file names', () => {
  it('sanitises names for every OS', () => {
    expect(sanitizeFileName('a/b\\c:d*e?.txt')).toBe('a_b_c_d_e_.txt')
    expect(sanitizeFileName('  ..hidden.. ')).toBe('hidden')
    expect(sanitizeFileName('CON.txt')).toBe('_CON.txt')
    expect(sanitizeFileName('')).toBe('article')
    expect(sanitizeFileName('x'.repeat(300) + '.txt').length).toBeLessThanOrEqual(120)
    expect(sanitizeFileName('../../etc/passwd')).not.toContain('/')
  })

  it('fills the pattern and pads the number', () => {
    expect(buildFileName('{title}-{n}.txt', { title: 'Dogs', n: 7, total: 120 })).toBe(
      'Dogs-007.txt'
    )
    expect(buildFileName('{n}_{title}.txt', { title: 'A', n: 1, total: 9 })).toBe('1_A.txt')
    expect(
      buildFileName('{title}-{date}.txt', { title: 'A', n: 1, total: 1, date: '2026-01-02' })
    ).toBe('A-2026-01-02.txt')
  })

  it('adds a number when the pattern has none, and an extension when missing', () => {
    expect(buildFileName('article.txt', { title: 'x', n: 2, total: 5 })).toBe('article-2.txt')
    expect(buildFileName('article.txt', { title: 'x', n: 1, total: 1 })).toBe('article.txt')
    expect(buildFileName('{title}', { title: 'x', n: 1, total: 1 })).toBe('x.txt')
    expect(buildFileName('', { title: 'x', n: 3, total: 10 })).toBe('x-03.txt')
  })

  it('stops a title from escaping the folder', () => {
    expect(buildFileName('{title}.txt', { title: '../../evil', n: 1, total: 1 })).not.toMatch(
      /[/\\]/
    )
  })
})

describe('readArticleFile', () => {
  it('reads plain text, stripping a UTF-8 BOM and normalising line endings', async () => {
    const p = join(dir, 'a.txt')
    writeFileSync(p, Buffer.from('﻿Hello\r\nWorld', 'utf8'))
    expect((await readArticleFile(p)).text).toBe('Hello\nWorld')
  })

  it('reads UTF-16 files', async () => {
    const p = join(dir, 'u16.txt')
    writeFileSync(p, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Café', 'utf16le')]))
    expect((await readArticleFile(p)).text).toBe('Café')
  })

  it('falls back to Windows-1252 for old text files', async () => {
    const p = join(dir, 'old.txt')
    writeFileSync(p, Buffer.from([0x43, 0x61, 0x66, 0xe9])) // "Café" in cp1252
    expect((await readArticleFile(p)).text).toBe('Café')
  })

  it('reads RTF', async () => {
    const p = join(dir, 'a.rtf')
    writeFileSync(p, '{\\rtf1\\ansi Hello\\par World}')
    expect((await readArticleFile(p)).text).toBe('Hello\nWorld')
  })

  it('reads Word .docx files', async () => {
    const r = await readArticleFile(resolve(import.meta.dirname, 'fixtures/sample.docx'))
    expect(r.name).toBe('sample.docx')
    expect(r.text).toBe('The quick brown fox.\n\nCafé jumps over the lazy dog.')
  })

  it('rejects unsupported types, missing files and broken documents with a clear error', async () => {
    const exe = join(dir, 'a.exe')
    writeFileSync(exe, 'x')
    await expect(readArticleFile(exe)).rejects.toThrow(/cannot open \.exe/)
    await expect(readArticleFile(join(dir, 'missing.txt'))).rejects.toThrow()
    const bad = join(dir, 'bad.docx')
    writeFileSync(bad, 'this is not a zip file')
    await expect(readArticleFile(bad)).rejects.toThrow(FileError)
  })
})

describe('massRewrite', () => {
  const text = 'The {quick|fast|rapid} {brown|red|grey} fox {jumps|leaps} over {a|the} dog.'

  it('writes the requested number of different articles', async () => {
    const out = join(dir, 'out')
    const r = await massRewrite({
      text,
      count: 12,
      dir: out,
      pattern: '{title}-{n}.txt',
      title: 'Fox',
      seed: 1
    })
    expect(r.generated).toBe(12)
    expect(r.written).toHaveLength(12)
    expect(readdirSync(out).sort()[0]).toBe('Fox-01.txt')
    const contents = r.written.map((f) => readFileSync(f, 'utf8'))
    expect(new Set(contents).size).toBe(12)
    expect(contents.every((c) => validate(c).length === 0 && !c.includes('{'))).toBe(true)
  })

  it('reports when fewer versions exist than requested', async () => {
    const r = await massRewrite({ text: '{a|b}', count: 10, dir, pattern: 'x.txt', title: 't' })
    expect(r.generated).toBe(2)
    expect(r.exhausted).toBe(true)
  })

  it('never overwrites existing files', async () => {
    writeFileSync(join(dir, 'x-1.txt'), 'keep me')
    const r = await massRewrite({ text: '{a|b}', count: 2, dir, pattern: 'x-{n}.txt', title: 't' })
    expect(readFileSync(join(dir, 'x-1.txt'), 'utf8')).toBe('keep me')
    expect(r.written.map((f) => f.replace(/^.*[/\\]/, '')).sort()).toEqual([
      'x-1 (2).txt',
      'x-2.txt'
    ])
  })

  it('keeps required phrases in every version', async () => {
    const r = await massRewrite({
      text: 'Buy {red widgets|blue widgets|cheap things} {now|today}',
      count: 4,
      dir,
      pattern: 'a-{n}.txt',
      title: 't',
      required: ['widgets'],
      seed: 3
    })
    expect(r.written.length).toBeGreaterThan(0)
    expect(r.written.every((f) => readFileSync(f, 'utf8').includes('widgets'))).toBe(true)
  })

  it('reports progress and can be cancelled', async () => {
    const ctrl = new AbortController()
    const seen: number[] = []
    const r = await massRewrite(
      {
        text: Array.from({ length: 12 }, () => '{a|b|c}').join(' '),
        count: 50,
        dir,
        pattern: 'n-{n}.txt',
        title: 't',
        seed: 1
      },
      (p) => {
        seen.push(p.done)
        if (p.done === 5) ctrl.abort()
      },
      ctrl.signal
    )
    expect(r.cancelled).toBe(true)
    expect(r.written).toHaveLength(5)
    expect(seen).toEqual([1, 2, 3, 4, 5])
  })

  it('fills CSV templates', async () => {
    const data = parseTemplateCsv('name;color\nSony;brown\nNokia;blue')
    const r = await massRewrite({
      text: 'The [name] is {nice|good} in [color].',
      count: 1,
      dir,
      pattern: 'p-{n}.txt',
      title: 't',
      template: { data, mode: 'sets' }
    })
    expect(r.written).toHaveLength(2)
    const all = r.written.map((f) => readFileSync(f, 'utf8')).join('\n')
    expect(all).toContain('Sony')
    expect(all).toContain('Nokia')
    expect(all).not.toContain('[')
  })

  it('rejects silly counts', async () => {
    for (const count of [0, -1, 10_001, NaN]) {
      await expect(
        massRewrite({ text: 'x', count, dir, pattern: 'a.txt', title: 't' })
      ).rejects.toThrow(/between 1 and/)
    }
  })

  it('writes 1,000 articles in a reasonable time', async () => {
    const big = Array.from({ length: 40 }, () => '{one|two|three|four} word').join(' ')
    const t = Date.now()
    const r = await massRewrite({
      text: big,
      count: 1000,
      dir,
      pattern: 'b-{n}.txt',
      title: 't',
      seed: 1
    })
    expect(r.written).toHaveLength(1000)
    expect(Date.now() - t).toBeLessThan(15_000)
    expect(stripSpins(big).length).toBeGreaterThan(0)
    expect(existsSync(r.written[999] as string)).toBe(true)
  })
})

describe('SpellService', () => {
  it('flags misspellings, suggests fixes, and learns new words', async () => {
    const s = await SpellService.create(['Magicwords'])
    expect(s.misspelled(['hello', 'helo', 'World', 'wrold', "don't", 'Magicwords'])).toEqual([
      'helo',
      'wrold'
    ])
    expect(s.suggest('helo')).toContain('hello')
    s.add('wrold')
    expect(s.misspelled(['wrold'])).toEqual([])
  })

  it('ignores numbers, acronyms and checks hyphenated words by part', async () => {
    const s = await SpellService.create()
    expect(s.misspelled(['2026', 'NASA', 'SEO', 'well-known', 'wel-known', 'it’s'])).toEqual([
      'wel-known'
    ])
  })
})
