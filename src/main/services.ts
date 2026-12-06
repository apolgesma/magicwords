import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { containsPhrase } from '../core/spintax/phrases'
import { stripSpins } from '../core/spintax/convert'
import { scanSpinnable, type SpinnableRange } from '../core/spintax/spinnable'
import { Thesaurus } from '../core/thesaurus/thesaurus'
import type { SynonymGroup } from '../core/thesaurus/types'
import { TokenMatcher } from '../core/tokens/matcher'
import type { AppliedToken } from '../core/tokens/types'
import type { AppInfo } from '../shared/api'
import { Library } from './db/library'
import { SqliteThesaurusSource } from './db/thesaurusSource'
import { SpellService } from './spell'

export interface ServicePaths {
  /** folder holding thesaurus.db (project `resources/` in dev, process.resourcesPath when packaged) */
  resourcesDir: string
  /** per-user data folder */
  userDataDir: string
  appVersion: string
  electronVersion: string
}

/** Everything the main process owns. Kept separate from Electron's `app` so it can be tested. */
export class Services {
  readonly library: Library
  readonly thesaurusSource: SqliteThesaurusSource
  private readonly thesaurus: Thesaurus
  private matcher: TokenMatcher | null = null
  private tokenPhrases: Set<string> | null = null
  private readonly hasCache = new Map<string, boolean>()
  private spellPromise: Promise<SpellService> | null = null

  constructor(private readonly paths: ServicePaths) {
    const thesaurusPath = join(paths.resourcesDir, 'thesaurus.db')
    if (!existsSync(thesaurusPath)) {
      throw new Error(
        `Thesaurus database not found at ${thesaurusPath}. Run: npm run build:thesaurus`
      )
    }
    mkdirSync(paths.userDataDir, { recursive: true }) // does not exist on a first launch
    this.library = new Library(join(paths.userDataDir, 'library.db'))
    this.thesaurusSource = new SqliteThesaurusSource(thesaurusPath)
    this.thesaurus = new Thesaurus(this.thesaurusSource, this.library.customSource())
  }

  get userDataDir(): string {
    return this.paths.userDataDir
  }

  /** where the error log is written */
  get logDir(): string {
    return join(this.paths.userDataDir, 'logs')
  }

  appInfo(): AppInfo {
    return {
      name: 'MagicWords',
      version: this.paths.appVersion,
      platform: process.platform,
      electron: this.paths.electronVersion,
      chrome: process.versions.chrome ?? '',
      node: process.versions.node,
      arch: process.arch,
      thesaurus: this.thesaurusSource.info(),
      tokenCount: this.library.tokenCount(),
      dataFolder: this.paths.userDataDir,
      logFile: join(this.logDir, 'magicwords.log')
    }
  }

  lookupSynonyms(word: string): SynonymGroup[] {
    return this.thesaurus.lookup(word.slice(0, 200)).groups
  }

  // ---------------------------------------------------------------- tokens

  /** Call after tokens are added, edited, deleted or imported. */
  tokensChanged(): void {
    this.matcher = null
    this.tokenPhrases = null
    this.hasCache.clear()
  }

  /** Call after custom synonyms change. */
  customSynonymsChanged(): void {
    this.hasCache.clear()
  }

  applyTokens(text: string, projectId = 0): { text: string; applied: AppliedToken[] } {
    this.matcher ??= new TokenMatcher(this.library.allTokens())
    return this.matcher.apply(text, { protectedPhrases: this.library.protectedFor(projectId) })
  }

  private tokenSet(): Set<string> {
    this.tokenPhrases ??= new Set(this.library.allTokens().map((t) => t.phrase.toLowerCase()))
    return this.tokenPhrases
  }

  // ------------------------------------------------------------- fast spin

  /** Does this lower-case word or phrase have a saved token or any synonym? */
  private hasAlternatives(phrase: string): boolean {
    const hit = this.hasCache.get(phrase)
    if (hit !== undefined) return hit
    const ok = this.tokenSet().has(phrase) || this.thesaurus.lookup(phrase).groups.length > 0
    if (this.hasCache.size > 50_000) this.hasCache.clear()
    this.hasCache.set(phrase, ok)
    return ok
  }

  scanSpinnable(text: string, projectId = 0): SpinnableRange[] {
    return scanSpinnable(text, (p) => this.hasAlternatives(p), {
      protectedPhrases: this.library.protectedFor(projectId)
    })
  }

  // ----------------------------------------------------------- mass rewrite

  /**
   * Phrases every rewritten version must keep: the protected words and the project's main and
   * secondary keywords, as far as they actually occur in the article.
   */
  requiredPhrases(text: string, projectId = 0): string[] {
    const original = stripSpins(text, 'first')
    const t = this.library.targetKeywords(projectId)
    const all = new Set([...this.library.protectedFor(projectId), t.main, ...t.secondary])
    return [...all].filter((p) => p.trim() && containsPhrase(original, p))
  }

  /** Saved articles of a project, as plain text, to compare rewritten versions against. */
  libraryTexts(projectId: number, limit = 100): Array<{ name: string; text: string }> {
    return this.library
      .listArticles(projectId)
      .slice(0, limit)
      .map((a) => ({
        name: a.title,
        text: stripSpins(this.library.getArticle(a.id)?.content ?? '', 'first')
      }))
  }

  // ------------------------------------------------------------ spell check

  spell(): Promise<SpellService> {
    this.spellPromise ??= SpellService.create(this.library.userWords())
    return this.spellPromise
  }

  close(): void {
    this.library.close()
    this.thesaurusSource.close()
  }
}
