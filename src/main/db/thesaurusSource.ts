import Database from 'better-sqlite3'
import type { Pos, RawGroup, ThesaurusSource } from '../../core/thesaurus/types'

/** Read-only access to resources/thesaurus.db (built by scripts/build-thesaurus.ts). */
export class SqliteThesaurusSource implements ThesaurusSource {
  private readonly db: Database.Database
  private readonly groupsStmt: Database.Statement
  private readonly excFormStmt: Database.Statement
  private readonly excLemmaStmt: Database.Statement
  private readonly cache = new Map<string, RawGroup[]>()

  constructor(path: string) {
    this.db = new Database(path, { readonly: true, fileMustExist: true })
    this.groupsStmt = this.db.prepare(
      `SELECT g.id, g.source, g.pos, g.gloss, g.words
         FROM lemma_groups lg JOIN groups g ON g.id = lg.group_id
        WHERE lg.lemma = ?
        ORDER BY lg.rank, g.id`
    )
    this.excFormStmt = this.db.prepare('SELECT pos, lemma FROM exceptions WHERE form = ?')
    this.excLemmaStmt = this.db.prepare('SELECT pos, form FROM exceptions WHERE lemma = ?')
  }

  findGroups(lemma: string): RawGroup[] {
    const hit = this.cache.get(lemma)
    if (hit) return hit
    const rows = this.groupsStmt.all(lemma) as Array<{
      id: number
      source: 'wordnet' | 'moby'
      pos: Pos | ''
      gloss: string
      words: string
    }>
    const groups = rows.map((r) => ({ ...r, words: r.words.split('|') }))
    if (this.cache.size > 5000) this.cache.clear()
    this.cache.set(lemma, groups)
    return groups
  }

  findExceptions(form: string): Array<{ pos: Pos; lemma: string }> {
    return this.excFormStmt.all(form) as Array<{ pos: Pos; lemma: string }>
  }

  irregularForms(lemma: string): Array<{ pos: Pos; form: string }> {
    return this.excLemmaStmt.all(lemma) as Array<{ pos: Pos; form: string }>
  }

  info(): Record<string, string> {
    const rows = this.db.prepare('SELECT key, value FROM meta').all() as Array<{
      key: string
      value: string
    }>
    return Object.fromEntries(rows.map((r) => [r.key, r.value]))
  }

  close(): void {
    this.db.close()
  }
}
