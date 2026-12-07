import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildFileName, sanitizeFileName } from '@core/text/filename'
import { FileError, readArticleFile } from '../src/main/files'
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

  it("reads a Word file's formatting, saving its pictures once", async () => {
    const { Document, HeadingLevel, ImageRun, Packer, Paragraph, TextRun } = await import('docx')
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    )
    const word = new Document({
      sections: [
        {
          children: [
            new Paragraph({ text: 'Tea', heading: HeadingLevel.HEADING_1 }),
            new Paragraph({
              children: [
                new TextRun({ text: 'Strong', bold: true }),
                new ImageRun({
                  type: 'png',
                  data: png,
                  transformation: { width: 10, height: 10 },
                  altText: { name: 'dot', title: 'dot', description: 'A dot' }
                })
              ]
            })
          ]
        }
      ]
    })
    const p = join(dir, 'My tea.docx')
    writeFileSync(p, await Packer.toBuffer(word))
    const pics = join(dir, 'pics')
    const r = await readArticleFile(p, { pictureFolder: pics })
    expect(r.text).toContain('Tea')
    expect(r.html).toContain('<h1>Tea</h1>')
    expect(r.html).toContain('<strong>Strong</strong>')
    const src = /<img [^>]*src="([^"]+)"/.exec(r.html ?? '')?.[1] ?? ''
    expect(src).toMatch(/^file:\/\/.*\/pics\/My-tea-[0-9a-f]{12}\.png$/)
    expect(readdirSync(pics)).toHaveLength(1)
    // opened again: the same picture file
    await readArticleFile(p, { pictureFolder: pics })
    expect(readdirSync(pics)).toHaveLength(1)
    // without a folder the pictures are left out
    expect((await readArticleFile(p)).html).not.toMatch(/src="[^"]/)
  })

  it('reads web pages as HTML with their address', async () => {
    const p = join(dir, 'page.html')
    writeFileSync(p, '<html><body><h1>Hi</h1><img src="cup.jpg"></body></html>')
    const r = await readArticleFile(p)
    expect(r.html).toContain('<h1>Hi</h1>')
    expect(r.text).toBe('')
    expect(r.base).toMatch(/^file:\/\/.*\/page\.html$/)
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
