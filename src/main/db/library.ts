import Database from 'better-sqlite3'
import type { Usage } from '../../core/ai/models'
import { EMPTY_META, type PageMeta } from '../../core/seo/types'
import { isArticleFormat } from '../../core/formats'
import { flattenSpintax, hasSpintax } from '../../core/text/legacySpintax'

/** Keywords with project id 0 apply to every project. */
export const GLOBAL = 0

export type KeywordKind = 'protected' | 'target' | 'secondary'

export interface Project {
  id: number
  name: string
  notes: string
  createdAt: string
  updatedAt: string
}
export interface Article {
  id: number
  projectId: number
  title: string
  /** spintax source text */
  content: string
  /** meta title, description, author and dates */
  meta: PageMeta
  createdAt: string
  updatedAt: string
}
export type ArticleSummary = Omit<Article, 'content' | 'meta'>
export interface ArticleVersion {
  id: number
  articleId: number
  label: string
  content: string
  createdAt: string
}
/** a kept version without its text, for lists */
export type VersionSummary = Omit<ArticleVersion, 'content'>
/** the most versions kept per article; older ones are removed when a new one is added */
export const MAX_VERSIONS = 30
export interface Keyword {
  id: number
  projectId: number
  kind: KeywordKind
  keyword: string
}
export interface AiUsageEvent {
  projectId: number
  task: string
  model: string
  usage: Usage
  costUsd: number
}

export interface AiUsageSummary {
  since: string
  calls: number
  inputTokens: number
  outputTokens: number
  costUsd: number
  byTask: Array<{ task: string; calls: number; costUsd: number }>
  byProject: Array<{ projectId: number; costUsd: number }>
}

/** Each entry upgrades the database by one version. Never edit an old entry; append a new one. */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE projects (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE articles (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_articles_project ON articles (project_id, updated_at);

  CREATE TABLE article_versions (
    id INTEGER PRIMARY KEY,
    article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_versions_article ON article_versions (article_id, id);

  CREATE TABLE keywords (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL CHECK (kind IN ('protected','target','secondary')),
    keyword TEXT NOT NULL COLLATE NOCASE,
    UNIQUE (project_id, kind, keyword)
  );
  CREATE TRIGGER trg_project_keywords AFTER DELETE ON projects
  BEGIN DELETE FROM keywords WHERE project_id = OLD.id; END;

  CREATE TABLE tokens (
    id INTEGER PRIMARY KEY,
    phrase TEXT NOT NULL UNIQUE COLLATE NOCASE,
    alternatives TEXT NOT NULL
  );

  CREATE TABLE custom_synonyms (
    id INTEGER PRIMARY KEY,
    word TEXT NOT NULL UNIQUE COLLATE NOCASE,
    synonyms TEXT NOT NULL
  );
  `,
  // v2: words the user added to the spell checker
  `
  CREATE TABLE user_dictionary (word TEXT PRIMARY KEY COLLATE NOCASE);
  `,
  // v3: page details (meta title, description, author, dates) kept with each article
  `
  ALTER TABLE articles ADD COLUMN meta TEXT NOT NULL DEFAULT '{}';
  `,
  // v4: what the AI features cost, one row per request (for the monthly limit and the usage report)
  `
  CREATE TABLE ai_usage (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 0,
    task TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    cache_read INTEGER NOT NULL,
    cache_write INTEGER NOT NULL,
    cost_usd REAL NOT NULL
  );
  CREATE INDEX idx_ai_usage_at ON ai_usage (at);
  `,
  // v5: results of the paid checks (web plagiarism, AI detection) and saved quality reports
  `
  CREATE TABLE check_runs (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    article_id INTEGER NOT NULL DEFAULT 0,
    project_id INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL CHECK (kind IN ('plagiarism','detect','report')),
    provider TEXT NOT NULL,
    hash TEXT NOT NULL,
    words INTEGER NOT NULL,
    cost_usd REAL,
    credits REAL,
    text TEXT NOT NULL DEFAULT '',
    result TEXT NOT NULL
  );
  CREATE INDEX idx_check_runs_article ON check_runs (article_id, kind, id);
  CREATE INDEX idx_check_runs_at ON check_runs (at);
  CREATE TRIGGER trg_article_checks AFTER DELETE ON articles
  BEGIN DELETE FROM check_runs WHERE article_id = OLD.id; END;
  `
]

export type CheckRunKind = 'plagiarism' | 'detect' | 'report'

export interface CheckRunInput {
  /** 0 when the text is not a library article */
  articleId: number
  projectId: number
  kind: CheckRunKind
  provider: string
  hash: string
  words: number
  costUsd: number | null
  credits: number | null
  text: string
  /** JSON */
  result: string
}

export interface CheckRunRow extends CheckRunInput {
  id: number
  at: string
}

interface CheckRunDbRow {
  id: number
  at: string
  article_id: number
  project_id: number
  kind: CheckRunKind
  provider: string
  hash: string
  words: number
  cost_usd: number | null
  credits: number | null
  text: string
  result: string
}

const toCheckRun = (r: CheckRunDbRow): CheckRunRow => ({
  id: r.id,
  at: r.at,
  articleId: r.article_id,
  projectId: r.project_id,
  kind: r.kind,
  provider: r.provider,
  hash: r.hash,
  words: r.words,
  costUsd: r.cost_usd,
  credits: r.credits,
  text: r.text,
  result: r.result
})

export interface CheckSpend {
  since: string
  byProvider: Array<{ provider: string; runs: number; costUsd: number; credits: number }>
}

const now = (): string => new Date().toISOString()

/** The user's data: projects, articles and their versions, keywords and settings. */
export class Library {
  readonly db: Database.Database

  constructor(path: string) {
    this.db = new Database(path)
    if (path !== ':memory:') this.db.pragma('journal_mode = WAL')
    this.db.pragma('foreign_keys = ON')
    try {
      this.migrate()
      this.flattenOldSpintax()
    } catch (e) {
      this.db.close() // don't leave the file locked (matters on Windows)
      throw e
    }
  }

  private migrate(): void {
    const current = this.db.pragma('user_version', { simple: true }) as number
    if (current > MIGRATIONS.length) {
      throw new Error(
        `This data file was created by a newer version of MagicWords (schema ${current}).`
      )
    }
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.db.transaction(() => {
        this.db.exec(MIGRATIONS[v] as string)
        this.db.pragma(`user_version = ${v + 1}`)
      })()
    }
  }

  /**
   * Articles saved by older versions can hold spintax ({big|large}). Once, they are turned into
   * plain wording (the first option of each spin); the spun text is kept as a version.
   * Returns how many articles changed.
   */
  flattenOldSpintax(): number {
    const DONE = 'spintax_flattened'
    if (this.getSetting(DONE)) return 0
    let changed = 0
    this.db.transaction(() => {
      const rows = this.db.prepare('SELECT id, content FROM articles').all() as Array<{
        id: number
        content: string
      }>
      const update = this.db.prepare('UPDATE articles SET content = ? WHERE id = ?')
      for (const r of rows) {
        if (!hasSpintax(r.content)) continue
        this.addVersion(r.id, 'With spins (before spinning was removed)', r.content)
        update.run(flattenSpintax(r.content), r.id)
        changed++
      }
      this.setSetting(DONE, new Date().toISOString())
    })()
    return changed
  }

  close(): void {
    this.db.close()
  }

  // ---------------------------------------------------------------- settings

  getSetting(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      { value: string } | undefined
    return row?.value
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(key, value)
  }

  // ------------------------------------------------------- recent files / spell

  recentFiles(): string[] {
    try {
      const v = JSON.parse(this.getSetting('recent_files') ?? '[]') as unknown
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
    } catch {
      return []
    }
  }

  pushRecentFile(path: string, max = 10): string[] {
    const list = [path, ...this.recentFiles().filter((p) => p !== path)].slice(0, max)
    this.setSetting('recent_files', JSON.stringify(list))
    return list
  }

  userWords(): string[] {
    return (
      this.db.prepare('SELECT word FROM user_dictionary ORDER BY word').all() as Array<{
        word: string
      }>
    ).map((r) => r.word)
  }

  addUserWord(word: string): void {
    const w = word.trim()
    if (w) this.db.prepare('INSERT OR IGNORE INTO user_dictionary (word) VALUES (?)').run(w)
  }

  removeUserWord(word: string): void {
    this.db.prepare('DELETE FROM user_dictionary WHERE word = ?').run(word)
  }

  // ------------------------------------------------------------------ AI usage

  recordAiUsage(e: AiUsageEvent): void {
    this.db
      .prepare(
        'INSERT INTO ai_usage (at, project_id, task, model, input_tokens, output_tokens, cache_read, cache_write, cost_usd) VALUES (?,?,?,?,?,?,?,?,?)'
      )
      .run(
        now(),
        e.projectId,
        e.task,
        e.model,
        e.usage.input,
        e.usage.output,
        e.usage.cacheRead,
        e.usage.cacheWrite,
        e.costUsd
      )
  }

  /** Dollars spent on AI requests since the given ISO time. */
  aiSpendSince(sinceIso: string): number {
    const r = this.db
      .prepare('SELECT COALESCE(SUM(cost_usd), 0) AS c FROM ai_usage WHERE at >= ?')
      .get(sinceIso) as {
      c: number
    }
    return r.c
  }

  aiUsageSummary(sinceIso: string): AiUsageSummary {
    const total = this.db
      .prepare(
        'SELECT COUNT(*) AS calls, COALESCE(SUM(input_tokens + cache_read + cache_write), 0) AS i, COALESCE(SUM(output_tokens), 0) AS o, COALESCE(SUM(cost_usd), 0) AS c FROM ai_usage WHERE at >= ?'
      )
      .get(sinceIso) as { calls: number; i: number; o: number; c: number }
    const byTask = this.db
      .prepare(
        'SELECT task, COUNT(*) AS calls, SUM(cost_usd) AS c FROM ai_usage WHERE at >= ? GROUP BY task ORDER BY c DESC'
      )
      .all(sinceIso) as Array<{ task: string; calls: number; c: number }>
    const byProject = this.db
      .prepare(
        'SELECT project_id AS p, SUM(cost_usd) AS c FROM ai_usage WHERE at >= ? GROUP BY project_id ORDER BY c DESC'
      )
      .all(sinceIso) as Array<{ p: number; c: number }>
    return {
      since: sinceIso,
      calls: total.calls,
      inputTokens: total.i,
      outputTokens: total.o,
      costUsd: total.c,
      byTask: byTask.map((r) => ({ task: r.task, calls: r.calls, costUsd: r.c })),
      byProject: byProject.map((r) => ({ projectId: r.p, costUsd: r.c }))
    }
  }

  // ------------------------------------------------------------- paid check results

  saveCheckRun(r: CheckRunInput): number {
    const info = this.db
      .prepare(
        'INSERT INTO check_runs (at, article_id, project_id, kind, provider, hash, words, cost_usd, credits, text, result) VALUES (?,?,?,?,?,?,?,?,?,?,?)'
      )
      .run(
        now(),
        r.articleId,
        r.projectId,
        r.kind,
        r.provider,
        r.hash,
        r.words,
        r.costUsd,
        r.credits,
        r.text,
        r.result
      )
    return Number(info.lastInsertRowid)
  }

  /** The newest saved run of a kind for an article, or null. */
  latestCheckRun(articleId: number, kind: CheckRunKind): CheckRunRow | null {
    const r = this.db
      .prepare(
        'SELECT * FROM check_runs WHERE article_id = ? AND kind = ? ORDER BY id DESC LIMIT 1'
      )
      .get(articleId, kind) as CheckRunDbRow | undefined
    return r ? toCheckRun(r) : null
  }

  /** What the paid checks have cost since the given ISO time, by provider. */
  checkSpendSince(sinceIso: string): CheckSpend {
    const rows = this.db
      .prepare(
        "SELECT provider, COUNT(*) AS runs, COALESCE(SUM(cost_usd), 0) AS usd, COALESCE(SUM(credits), 0) AS credits FROM check_runs WHERE at >= ? AND kind != 'report' GROUP BY provider"
      )
      .all(sinceIso) as Array<{ provider: string; runs: number; usd: number; credits: number }>
    return {
      since: sinceIso,
      byProvider: rows.map((r) => ({
        provider: r.provider,
        runs: r.runs,
        costUsd: r.usd,
        credits: r.credits
      }))
    }
  }

  // ---------------------------------------------------------------- projects

  createProject(name: string, notes = ''): Project {
    const t = now()
    const info = this.db
      .prepare('INSERT INTO projects (name, notes, created_at, updated_at) VALUES (?,?,?,?)')
      .run(name.trim() || 'Untitled project', notes, t, t)
    return this.getProject(Number(info.lastInsertRowid)) as Project
  }

  getProject(id: number): Project | undefined {
    const r = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
      ProjectRow | undefined
    return r && toProject(r)
  }

  listProjects(): Project[] {
    const rows = this.db
      .prepare('SELECT * FROM projects ORDER BY updated_at DESC, id DESC')
      .all() as ProjectRow[]
    return rows.map(toProject)
  }

  updateProject(id: number, patch: { name?: string; notes?: string }): void {
    const p = this.getProject(id)
    if (!p) throw new Error(`Project ${id} not found`)
    this.db
      .prepare('UPDATE projects SET name = ?, notes = ?, updated_at = ? WHERE id = ?')
      .run(patch.name?.trim() || p.name, patch.notes ?? p.notes, now(), id)
  }

  /** Deletes the project with its articles, versions and keywords. */
  deleteProject(id: number): void {
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  }

  // ---------------------------------------------------------------- articles

  createArticle(
    projectId: number,
    title: string,
    content = '',
    meta: Partial<PageMeta> = {}
  ): Article {
    const t = now()
    const info = this.db
      .prepare(
        'INSERT INTO articles (project_id, title, content, meta, created_at, updated_at) VALUES (?,?,?,?,?,?)'
      )
      .run(
        projectId,
        title.trim() || 'Untitled article',
        content,
        JSON.stringify({ ...EMPTY_META, ...meta }),
        t,
        t
      )
    this.touchProject(projectId)
    return this.getArticle(Number(info.lastInsertRowid)) as Article
  }

  getArticle(id: number): Article | undefined {
    const r = this.db.prepare('SELECT * FROM articles WHERE id = ?').get(id) as
      ArticleRow | undefined
    return r && toArticle(r)
  }

  listArticles(projectId: number): ArticleSummary[] {
    const rows = this.db
      .prepare(
        'SELECT id, project_id, title, created_at, updated_at FROM articles WHERE project_id = ? ORDER BY updated_at DESC, id DESC'
      )
      .all(projectId) as ArticleRow[]
    return rows.map((r) => {
      const { content: _content, meta: _meta, ...rest } = toArticle({ ...r, content: '' })
      void _content
      void _meta
      return rest
    })
  }

  updateArticle(
    id: number,
    patch: { title?: string; content?: string; meta?: Partial<PageMeta> }
  ): void {
    const a = this.getArticle(id)
    if (!a) throw new Error(`Article ${id} not found`)
    this.db
      .prepare('UPDATE articles SET title = ?, content = ?, meta = ?, updated_at = ? WHERE id = ?')
      .run(
        patch.title?.trim() || a.title,
        patch.content ?? a.content,
        JSON.stringify({ ...a.meta, ...patch.meta }),
        now(),
        id
      )
    this.touchProject(a.projectId)
  }

  deleteArticle(id: number): void {
    this.db.prepare('DELETE FROM articles WHERE id = ?').run(id)
  }

  addVersion(articleId: number, label: string, content: string): ArticleVersion {
    const info = this.db
      .prepare(
        'INSERT INTO article_versions (article_id, label, content, created_at) VALUES (?,?,?,?)'
      )
      .run(articleId, label, content, now())
    return this.getVersion(Number(info.lastInsertRowid)) as ArticleVersion
  }

  /** Many generated versions at once (one transaction). */
  addVersions(articleId: number, labelPrefix: string, contents: string[]): number {
    const ins = this.db.prepare(
      'INSERT INTO article_versions (article_id, label, content, created_at) VALUES (?,?,?,?)'
    )
    const t = now()
    this.db.transaction(() => {
      contents.forEach((c, i) => ins.run(articleId, `${labelPrefix} ${i + 1}`, c, t))
    })()
    return contents.length
  }

  /** Remove one kept version. */
  deleteVersion(id: number): void {
    this.db.prepare('DELETE FROM article_versions WHERE id = ?').run(id)
  }

  /** Keep only the newest `keep` versions of an article. */
  pruneVersions(articleId: number, keep: number): void {
    this.db
      .prepare(
        'DELETE FROM article_versions WHERE article_id = ? AND id NOT IN (SELECT id FROM article_versions WHERE article_id = ? ORDER BY id DESC LIMIT ?)'
      )
      .run(articleId, articleId, keep)
  }

  getVersion(id: number): ArticleVersion | undefined {
    const r = this.db.prepare('SELECT * FROM article_versions WHERE id = ?').get(id) as
      VersionRow | undefined
    return r && toVersion(r)
  }

  listVersions(articleId: number): ArticleVersion[] {
    const rows = this.db
      .prepare('SELECT * FROM article_versions WHERE article_id = ? ORDER BY id')
      .all(articleId) as VersionRow[]
    return rows.map(toVersion)
  }

  private touchProject(id: number): void {
    this.db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(now(), id)
  }

  // ---------------------------------------------------------------- keywords

  /** Returns false if the keyword already exists. */
  addKeyword(projectId: number, kind: KeywordKind, keyword: string): boolean {
    const k = keyword.trim()
    if (!k) return false
    return (
      this.db
        .prepare('INSERT OR IGNORE INTO keywords (project_id, kind, keyword) VALUES (?,?,?)')
        .run(projectId, kind, k).changes > 0
    )
  }

  /** The one main (target) keyword of a project. An empty string clears it. */
  setMainKeyword(projectId: number, keyword: string): void {
    this.db.transaction(() => {
      this.db
        .prepare("DELETE FROM keywords WHERE project_id = ? AND kind = 'target'")
        .run(projectId)
      const k = keyword.trim()
      if (k) {
        // a keyword cannot be both main and secondary
        this.db
          .prepare(
            "DELETE FROM keywords WHERE project_id = ? AND kind = 'secondary' AND keyword = ?"
          )
          .run(projectId, k)
        this.addKeyword(projectId, 'target', k)
      }
    })()
  }

  /** Main and secondary keywords of a project, for the keyword and SEO checks. */
  targetKeywords(projectId: number): { main: string; secondary: string[] } {
    const rows = this.db
      .prepare(
        "SELECT kind, keyword FROM keywords WHERE project_id = ? AND kind IN ('target','secondary') ORDER BY id"
      )
      .all(projectId) as Array<{ kind: KeywordKind; keyword: string }>
    return {
      main: rows.find((r) => r.kind === 'target')?.keyword ?? '',
      secondary: rows.filter((r) => r.kind === 'secondary').map((r) => r.keyword)
    }
  }

  removeKeyword(id: number): void {
    this.db.prepare('DELETE FROM keywords WHERE id = ?').run(id)
  }

  listKeywords(projectId: number, kind?: KeywordKind): Keyword[] {
    const rows = (
      kind
        ? this.db
            .prepare('SELECT * FROM keywords WHERE project_id = ? AND kind = ? ORDER BY keyword')
            .all(projectId, kind)
        : this.db
            .prepare('SELECT * FROM keywords WHERE project_id = ? ORDER BY kind, keyword')
            .all(projectId)
    ) as KeywordRow[]
    return rows.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      kind: r.kind,
      keyword: r.keyword
    }))
  }

  /** Words that must never be spun: the global list plus this project's list. */
  protectedFor(projectId: number): string[] {
    const rows = this.db
      .prepare(
        "SELECT DISTINCT keyword FROM keywords WHERE kind = 'protected' AND project_id IN (0, ?) ORDER BY keyword"
      )
      .all(projectId) as Array<{ keyword: string }>
    return rows.map((r) => r.keyword)
  }
}

interface ProjectRow {
  id: number
  name: string
  notes: string
  created_at: string
  updated_at: string
}
interface ArticleRow {
  id: number
  project_id: number
  title: string
  content: string
  meta?: string
  created_at: string
  updated_at: string
}
interface VersionRow {
  id: number
  article_id: number
  label: string
  content: string
  created_at: string
}
interface KeywordRow {
  id: number
  project_id: number
  kind: KeywordKind
  keyword: string
}
const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  notes: r.notes,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})
function parseMeta(json: string | undefined): PageMeta {
  try {
    const o = JSON.parse(json ?? '{}') as Record<string, unknown>
    const out = { ...EMPTY_META }
    for (const k of Object.keys(out) as Array<keyof PageMeta>) {
      if (k !== 'format' && typeof o[k] === 'string') out[k] = o[k] as string
    }
    if (isArticleFormat(o.format)) out.format = o.format
    return out
  } catch {
    return { ...EMPTY_META }
  }
}

const toArticle = (r: ArticleRow): Article => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  content: r.content,
  meta: parseMeta(r.meta),
  createdAt: r.created_at,
  updatedAt: r.updated_at
})
const toVersion = (r: VersionRow): ArticleVersion => ({
  id: r.id,
  articleId: r.article_id,
  label: r.label,
  content: r.content,
  createdAt: r.created_at
})
