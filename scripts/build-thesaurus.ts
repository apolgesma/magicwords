/**
 * Builds resources/thesaurus.db from open-licensed data.
 *
 *   npm run build:thesaurus
 *
 * Inputs (downloaded or read from .cache/):
 *   - Princeton WordNet 3.1 "dict" files (required; WordNet licence, notice required)
 *   - Moby Thesaurus II, mthesaur.txt (optional; public domain). Put it at .cache/moby/mthesaur.txt.
 *     Source: Project Gutenberg ebook #3202.
 */
import Database from 'better-sqlite3'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const cache = join(root, '.cache')
const wnDir = join(cache, 'wn31')
const dictDir = join(wnDir, 'dict')
const mobyFile = join(cache, 'moby', 'mthesaur.txt')
const outFile = join(root, 'resources', 'thesaurus.db')
const licenceFile = join(root, 'resources', 'licenses', 'WORDNET-LICENSE.txt')
const WN_URL = 'https://wordnetcode.princeton.edu/wn3.1.dict.tar.gz'

type Pos = 'n' | 'v' | 'a' | 'r'
const FILES: Array<{ pos: Pos; name: string }> = [
  { pos: 'n', name: 'noun' },
  { pos: 'v', name: 'verb' },
  { pos: 'a', name: 'adj' },
  { pos: 'r', name: 'adv' }
]

async function ensureWordNet(): Promise<void> {
  const needed = FILES.flatMap((f) => [`data.${f.name}`, `index.${f.name}`, `${f.name}.exc`])
  if (needed.every((n) => existsSync(join(dictDir, n)))) return
  mkdirSync(wnDir, { recursive: true })
  const tgz = join(wnDir, 'wn31.tar.gz')
  if (!existsSync(tgz)) {
    console.log('Downloading WordNet 3.1 …')
    const res = await fetch(WN_URL)
    if (!res.ok) throw new Error(`WordNet download failed: HTTP ${res.status}`)
    writeFileSync(tgz, Buffer.from(await res.arrayBuffer()))
  }
  // extract only what is missing: the archive's files are read-only and cannot be overwritten
  const members = needed.filter((n) => !existsSync(join(dictDir, n))).map((n) => `dict/${n}`)
  execFileSync('tar', ['-xzf', tgz, '-C', wnDir, ...members], { stdio: 'inherit' })
}

function cleanWord(w: string): string {
  return w.replace(/\((?:a|p|ip)\)$/, '').replace(/_/g, ' ')
}

async function main(): Promise<void> {
  await ensureWordNet()
  mkdirSync(join(root, 'resources', 'licenses'), { recursive: true })
  if (existsSync(outFile)) rmSync(outFile)
  const db = new Database(outFile)
  db.pragma('journal_mode = OFF')
  db.pragma('synchronous = OFF')
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE groups (id INTEGER PRIMARY KEY, source TEXT NOT NULL, pos TEXT NOT NULL, gloss TEXT NOT NULL, words TEXT NOT NULL);
    CREATE TABLE lemma_groups (lemma TEXT NOT NULL, group_id INTEGER NOT NULL, rank INTEGER NOT NULL);
    CREATE TABLE exceptions (form TEXT NOT NULL, pos TEXT NOT NULL, lemma TEXT NOT NULL);
  `)
  const insGroup = db.prepare(
    'INSERT INTO groups (id, source, pos, gloss, words) VALUES (?,?,?,?,?)'
  )
  const insLemma = db.prepare('INSERT INTO lemma_groups (lemma, group_id, rank) VALUES (?,?,?)')
  const insExc = db.prepare('INSERT INTO exceptions (form, pos, lemma) VALUES (?,?,?)')
  let nextId = 1
  let wnGroups = 0
  let mobyGroups = 0
  let licenceWritten = false

  db.exec('BEGIN')
  for (const { pos, name } of FILES) {
    // sense order per lemma: index files list synset offsets most-frequent-sense first
    const rank = new Map<string, number>() // `${lemma}\t${offset}` -> position
    for (const line of readFileSync(join(dictDir, `index.${name}`), 'utf8').split('\n')) {
      if (!line || line.startsWith(' ')) continue
      const t = line.trim().split(' ')
      const lemma = (t[0] as string).replace(/_/g, ' ')
      const synsetCnt = parseInt(t[2] as string, 10)
      t.slice(t.length - synsetCnt).forEach((off, i) => rank.set(`${lemma}\t${off}`, i))
    }

    const dataLines = readFileSync(join(dictDir, `data.${name}`), 'utf8').split('\n')
    if (!licenceWritten) {
      // the header numbers its lines ("  1 This software..."): the notice is the text without them
      const header = dataLines
        .filter((l) => l.startsWith('  '))
        .map((l) =>
          l
            .slice(2)
            .replace(/^\d+ ?/, '')
            .trimEnd()
        )
      writeFileSync(licenceFile, header.join('\n') + '\n')
      licenceWritten = true
    }
    // adjectives: WordNet links similar-meaning synsets ("&") instead of merging them
    const adj = new Map<
      string,
      { words: string[]; head: boolean; gloss: string; similar: string[] }
    >()
    for (const line of dataLines) {
      if (!line || line.startsWith(' ')) continue
      const bar = line.indexOf('|')
      const head = line.slice(0, bar).trim().split(' ')
      const gloss =
        line
          .slice(bar + 1)
          .trim()
          .split(';')[0]
          ?.trim() ?? ''
      const offset = head[0] as string
      const wCnt = parseInt(head[3] as string, 16)
      const words: string[] = []
      for (let i = 0; i < wCnt; i++) words.push(cleanWord(head[4 + i * 2] as string))
      const unique = [...new Set(words)]
      if (pos === 'a') {
        const pCnt = parseInt(head[4 + wCnt * 2] as string, 10)
        const similar: string[] = []
        for (let p = 0; p < pCnt; p++) {
          const base = 5 + wCnt * 2 + p * 4
          if (head[base] === '&') similar.push(head[base + 1] as string)
        }
        adj.set(offset, { words: unique, head: head[2] === 'a', gloss, similar })
      }
      if (unique.length < 2) continue // nothing to offer as a synonym
      const id = nextId++
      insGroup.run(id, 'wordnet', pos, gloss, unique.join('|'))
      for (const w of unique) {
        insLemma.run(
          w.toLowerCase(),
          id,
          rank.get(`${w}\t${offset}`) ?? rank.get(`${w.toLowerCase()}\t${offset}`) ?? 99
        )
      }
      wnGroups++
    }

    if (pos === 'a') {
      for (const [, s] of adj) {
        if (s.similar.length === 0) continue
        const merged = new Set(s.words)
        for (const off of s.similar) for (const w of adj.get(off)?.words ?? []) merged.add(w)
        const all = [...merged].slice(0, 40)
        if (all.length <= s.words.length) continue // nothing new beyond the synset itself
        const id = nextId++
        insGroup.run(id, 'wordnet', 'a', `Similar: ${s.gloss}`, all.join('|'))
        for (const w of s.words) insLemma.run(w.toLowerCase(), id, 50)
        wnGroups++
      }
    }

    const excFile = join(dictDir, `${name}.exc`)
    for (const line of readFileSync(excFile, 'utf8').split('\n')) {
      const t = line.trim().split(' ')
      if (t.length < 2) continue
      for (const lemma of t.slice(1))
        insExc.run((t[0] as string).replace(/_/g, ' '), pos, lemma.replace(/_/g, ' '))
    }
  }

  let mobyUsed = false
  if (existsSync(mobyFile)) {
    mobyUsed = true
    for (const line of readFileSync(mobyFile, 'latin1').split(/\r?\n/)) {
      const parts = line
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      if (parts.length < 2) continue
      const id = nextId++
      insGroup.run(id, 'moby', '', '', parts.join('|'))
      insLemma.run((parts[0] as string).toLowerCase(), id, 1000)
      mobyGroups++
    }
  }
  db.exec('COMMIT')

  db.exec(`
    CREATE INDEX idx_lemma ON lemma_groups (lemma, rank);
    CREATE INDEX idx_exc_form ON exceptions (form);
    CREATE INDEX idx_exc_lemma ON exceptions (lemma);
  `)
  const meta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
  meta.run('wordnet', '3.1')
  meta.run('moby', mobyUsed ? 'II' : 'not included')
  meta.run('built', new Date().toISOString())
  meta.run('wordnet_groups', String(wnGroups))
  meta.run('moby_groups', String(mobyGroups))
  db.exec('VACUUM')
  db.close()
  console.log(`Wrote ${outFile}: ${wnGroups} WordNet groups, ${mobyGroups} Moby groups.`)
  if (!mobyUsed)
    console.log('Moby Thesaurus not found at .cache/moby/mthesaur.txt, built from WordNet only.')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
