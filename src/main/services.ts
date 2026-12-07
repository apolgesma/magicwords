import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Thesaurus } from '../core/thesaurus/thesaurus'
import type { SynonymGroup } from '../core/thesaurus/types'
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
    this.thesaurus = new Thesaurus(this.thesaurusSource)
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
      dataFolder: this.paths.userDataDir,
      logFile: join(this.logDir, 'magicwords.log')
    }
  }

  lookupSynonyms(word: string): SynonymGroup[] {
    return this.thesaurus.lookup(word.slice(0, 200)).groups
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
