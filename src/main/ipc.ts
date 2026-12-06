import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import {
  MASS_PROGRESS_CHANNEL,
  channel,
  type KeywordKind,
  type MagicWordsApi,
  type MassRewriteRequest
} from '../shared/api'
import type { PageMeta } from '../core/seo/types'
import { ARTICLE_FORMATS, type ArticleFormat } from '../core/formats'
import { readArticleFile, readPlainFile, writeTextFile } from './files'
import { massRewrite, type MassRewriteProgress } from './massRewrite'
import { aiHandlers } from './aiIpc'
import { checksHandlers } from './checksIpc'
import { imagesHandlers } from './imagesIpc'
import type { ImageService } from './images/service'
import type { ChecksService } from './checks/service'
import { exportReport } from './reportExport'
import { EXPORT_FORMATS, exportArticle, type ExportFormat } from './articleExport'
import { loadAppSettings, saveAppSettings, type AppSettings } from './appSettings'
import type { ErrorLog } from './log'
import type { LicenceManager } from './licence'
import { readNotices } from './notices'
import type { Updates } from './updates'
import type { AiService } from './ai/service'
import type { Services } from './services'
import { int, obj, oneOf, str, strList } from './validate'

/** Page details from the page: only known text fields, each of reasonable length. */
function metaFrom(v: unknown): Partial<PageMeta> | undefined {
  if (v === undefined) return undefined
  const o = obj(v, 'meta')
  const out: Partial<PageMeta> = {}
  for (const k of [
    'metaTitle',
    'metaDescription',
    'author',
    'datePublished',
    'dateModified'
  ] as const) {
    if (o[k] !== undefined) out[k] = str(o[k], k, 2000)
  }
  if (o.format !== undefined)
    out.format = oneOf<ArticleFormat | ''>(o.format, 'format', ['', ...ARTICLE_FORMATS])
  return out
}

type Handlers = {
  [K in keyof MagicWordsApi]: (
    ...args: unknown[]
  ) => Awaited<ReturnType<MagicWordsApi[K]>> | ReturnType<MagicWordsApi[K]>
}

const KINDS = ['protected', 'target', 'secondary'] as const

/** The app-wide parts that are not about articles: settings, log, licence and updates. */
export interface AppParts {
  log: ErrorLog
  licence: LicenceManager
  updates: Updates
  licensesDir: string
  /** pictures: photo sites, AI pictures, and fetching pictures for exports */
  images: ImageService
  /** called when the settings change, to apply the theme to the window and native dialogs */
  applySettings(s: AppSettings): void
}

/** Failures that are part of normal use and not worth a log line. */
const QUIET = /abort|cancel/i

export function registerIpc(
  s: Services,
  ai: AiService,
  checks: ChecksService,
  getWindow: () => BrowserWindow | null,
  parts: AppParts,
  testOptions: {
    fixedOutputFolder?: string
    fixedReportFolder?: string
    fixedExportFolder?: string
  } = {}
): void {
  let chosenFolder: string | null = null
  let running: AbortController | null = null

  const parent = (): BrowserWindow | undefined => getWindow() ?? undefined
  const openOne = async (name: string, extensions: string[]): Promise<string | null> => {
    const opts: Electron.OpenDialogOptions = {
      properties: ['openFile'],
      filters: [
        { name, extensions },
        { name: 'All files', extensions: ['*'] }
      ]
    }
    const win = parent()
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  }
  const saveAs = async (defaultName: string, content: string): Promise<string | null> => {
    const opts: Electron.SaveDialogOptions = {
      defaultPath: defaultName,
      filters: [
        { name: 'Text', extensions: ['txt'] },
        { name: 'All files', extensions: ['*'] }
      ]
    }
    const win = parent()
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    await writeTextFile(r.filePath, content)
    return r.filePath
  }

  const handlers: Handlers = {
    ...aiHandlers(ai, () => 0),
    ...imagesHandlers(parts.images, ai),
    ...checksHandlers(checks, (html, name, format) =>
      exportReport(
        { parent: parent(), fixedFolder: testOptions.fixedReportFolder },
        html,
        name,
        format
      )
    ),

    appInfo: () => s.appInfo(),

    lookupSynonyms: (word) => s.lookupSynonyms(str(word, 'word', 500)),
    scanSpinnable: (text, projectId) =>
      s.scanSpinnable(str(text, 'text'), int(projectId, 'projectId')),

    applyTokens: (text, projectId) => s.applyTokens(str(text, 'text'), int(projectId, 'projectId')),
    findToken: (phrase) => s.library.getToken(str(phrase, 'phrase', 500)) ?? null,
    searchTokens: (q, limit, offset) =>
      s.library.searchTokens(str(q, 'query', 200), int(limit, 'limit', 1), int(offset, 'offset')),
    saveToken: (phrase, alts) => {
      s.library.setToken(str(phrase, 'phrase', 500), strList(alts, 'alternatives', 500))
      s.tokensChanged()
    },
    deleteToken: (phrase) => {
      s.library.deleteToken(str(phrase, 'phrase', 500))
      s.tokensChanged()
    },
    clearTokens: () => {
      s.library.clearTokens()
      s.tokensChanged()
    },
    importTokensDialog: async () => {
      const path = await openOne('Token files', ['txt'])
      if (!path) return null
      const report = s.library.importTokens((await readPlainFile(path)).text)
      s.tokensChanged()
      return report
    },
    exportTokensDialog: () => saveAs('magictokens.txt', s.library.exportTokens()),

    addCustomSynonym: (word, synonym) => {
      s.library.addCustomSynonyms(str(word, 'word', 500), [str(synonym, 'synonym', 500)])
      s.customSynonymsChanged()
    },
    searchCustomSynonyms: (q, limit, offset) =>
      s.library.searchCustomSynonyms(
        str(q, 'query', 200),
        int(limit, 'limit', 1),
        int(offset, 'offset')
      ),
    saveCustomSynonyms: (word, synonyms) => {
      const w = str(word, 'word', 500)
      s.library.deleteCustomSynonyms(w)
      s.library.addCustomSynonyms(w, strList(synonyms, 'synonyms', 500))
      s.customSynonymsChanged()
    },
    deleteCustomSynonyms: (word) => {
      s.library.deleteCustomSynonyms(str(word, 'word', 500))
      s.customSynonymsChanged()
    },
    clearCustomSynonyms: () => {
      s.library.clearCustomSynonyms()
      s.customSynonymsChanged()
    },
    addCustomSynonymsMany: async (items) => {
      if (!Array.isArray(items) || items.length > 1000) throw new Error('items is invalid')
      const clean = items.map((it) => {
        const o = obj(it, 'item')
        return {
          phrase: str(o.phrase, 'phrase', 500),
          alternatives: strList(o.alternatives, 'alternatives', 50, 500)
        }
      })
      const report = s.library.addCustomSynonymsMany(clean)
      s.customSynonymsChanged()
      return report
    },
    importCustomSynonymsDialog: async () => {
      const path = await openOne('Synonym files', ['txt'])
      if (!path) return null
      const report = s.library.importCustomSynonyms((await readPlainFile(path)).text)
      s.customSynonymsChanged()
      return report
    },
    exportCustomSynonymsDialog: () =>
      saveAs('custom-synonyms.txt', s.library.exportCustomSynonyms()),

    openArticleDialog: async () => {
      const path = await openOne('Articles', ['txt', 'docx', 'doc', 'rtf', 'md', 'spin', 'text'])
      if (!path) return null
      const file = await readArticleFile(path)
      s.library.pushRecentFile(path)
      return file
    },
    openArticlePath: async (path) => {
      const file = await readArticleFile(str(path, 'path', 2000))
      s.library.pushRecentFile(file.path)
      return file
    },
    openCsvDialog: async () => {
      const path = await openOne('CSV files', ['csv', 'txt'])
      if (!path) return null
      const f = await readPlainFile(path)
      return { name: f.name, text: f.text }
    },
    saveTextDialog: (defaultName, content) =>
      saveAs(str(defaultName, 'file name', 255), str(content, 'content')),
    recentFiles: () => s.library.recentFiles(),
    exportArticle: (req) => {
      const o = obj(req, 'export')
      return exportArticle(
        {
          parent: parent(),
          fixedFolder: testOptions.fixedExportFolder,
          loadImage: (src) => parts.images.load(src)
        },
        {
          format: oneOf(o.format, 'format', EXPORT_FORMATS) as ExportFormat,
          name: str(o.name, 'name', 255),
          title: str(o.title, 'title', 300),
          text: str(o.text, 'text'),
          meta: metaFrom(o.meta)
        }
      )
    },

    appSettings: () => loadAppSettings(s.library),
    saveAppSettings: (patch) => {
      const next = saveAppSettings(s.library, obj(patch, 'settings'))
      parts.applySettings(next)
      return next
    },
    notices: () => readNotices(parts.licensesDir),
    openDataFolder: async () => {
      const err = await shell.openPath(s.userDataDir)
      if (err) throw new Error(err)
    },
    openLog: async () => {
      // the log only exists once something was written: make sure there is something to open
      parts.log.write('info', 'app', 'Log opened from the app')
      const err = await shell.openPath(parts.log.path)
      if (err) shell.showItemInFolder(parts.log.path)
    },
    logError: (message, detail) => {
      parts.log.write(
        'error',
        'window',
        str(message, 'message', 2000),
        str(detail, 'detail', 20_000)
      )
    },
    licenceStatus: () => parts.licence.status(),
    licenceActivate: (key) => parts.licence.activate(str(key, 'key', 200)),
    licenceRemove: () => parts.licence.remove(),
    updateStatus: () => parts.updates.status(),
    updateCheck: () => parts.updates.check(),
    updateInstall: () => parts.updates.installNow(),

    listProjects: () => s.library.listProjects(),
    createProject: (name) => s.library.createProject(str(name, 'name', 200)),
    deleteProject: (id) => s.library.deleteProject(int(id, 'id', 1)),
    listArticles: (projectId) => s.library.listArticles(int(projectId, 'projectId')),
    getArticle: (id) => s.library.getArticle(int(id, 'id', 1)) ?? null,
    saveArticle: (a) => {
      const o = obj(a, 'article')
      const projectId = int(o.projectId, 'projectId', 1)
      const title = str(o.title, 'title', 300)
      const content = str(o.content, 'content')
      const meta = metaFrom(o.meta)
      if (o.id === undefined) return s.library.createArticle(projectId, title, content, meta)
      const id = int(o.id, 'id', 1)
      s.library.updateArticle(id, { title, content, meta })
      return s.library.getArticle(id) as NonNullable<ReturnType<typeof s.library.getArticle>>
    },
    deleteArticle: (id) => s.library.deleteArticle(int(id, 'id', 1)),
    listKeywords: (projectId) => {
      const id = int(projectId, 'projectId')
      return id === 0
        ? s.library.listKeywords(0)
        : [...s.library.listKeywords(0), ...s.library.listKeywords(id)]
    },
    addKeyword: (projectId, kind, keyword) =>
      s.library.addKeyword(
        int(projectId, 'projectId'),
        oneOf(kind, 'kind', KINDS) as KeywordKind,
        str(keyword, 'keyword', 300)
      ),
    removeKeyword: (id) => s.library.removeKeyword(int(id, 'id', 1)),
    setMainKeyword: (projectId, keyword) =>
      s.library.setMainKeyword(int(projectId, 'projectId', 1), str(keyword, 'keyword', 300)),

    spellCheck: async (words) => (await s.spell()).misspelled(strList(words, 'words')),
    spellSuggest: async (word) => (await s.spell()).suggest(str(word, 'word', 100)),
    spellAdd: async (word) => {
      const w = str(word, 'word', 100)
      s.library.addUserWord(w)
      ;(await s.spell()).add(w)
    },

    chooseOutputFolder: async () => {
      // self-test only: the build under test cannot click a native folder dialog
      if (testOptions.fixedOutputFolder) return (chosenFolder = testOptions.fixedOutputFolder)
      const opts: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] }
      const win = parent()
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      chosenFolder = r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
      return chosenFolder
    },
    massRewrite: async (req) => {
      const o = obj(req, 'request')
      if (!chosenFolder) throw new Error('Choose an output folder first.')
      if (running) throw new Error('A mass rewrite is already running.')
      const r: MassRewriteRequest = {
        text: str(o.text, 'text'),
        count: int(o.count, 'count', 1),
        pattern: str(o.pattern, 'pattern', 200),
        title: str(o.title, 'title', 200),
        projectId: int(o.projectId, 'projectId'),
        seed: typeof o.seed === 'string' || typeof o.seed === 'number' ? o.seed : undefined,
        minUniqueness:
          typeof o.minUniqueness === 'number' ? Math.max(0, Math.min(100, o.minUniqueness)) : 0,
        compareLibrary: o.compareLibrary === true,
        template: o.template as MassRewriteRequest['template']
      }
      running = new AbortController()
      let last = 0
      const send = (p: MassRewriteProgress): void => {
        const now = Date.now()
        if (p.done === p.total || now - last > 50) {
          last = now
          getWindow()?.webContents.send(MASS_PROGRESS_CHANNEL, p)
        }
      }
      try {
        return await massRewrite(
          {
            text: r.text,
            count: r.count,
            dir: chosenFolder,
            pattern: r.pattern,
            title: r.title,
            seed: r.seed,
            required: s.requiredPhrases(r.text, r.projectId),
            minUniqueness: r.minUniqueness,
            library: r.compareLibrary ? s.libraryTexts(r.projectId) : undefined,
            template: r.template
          },
          send,
          running.signal
        )
      } finally {
        running = null
      }
    },
    cancelMassRewrite: () => {
      running?.abort()
    }
  }

  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle(channel(name), async (_e, ...args: unknown[]) => {
      try {
        return await fn(...args)
      } catch (e) {
        // the method name and the message only: arguments can hold article text or keys
        const message = e instanceof Error ? e.message : String(e)
        if (!QUIET.test(message)) parts.log.write('warn', `ipc ${name}`, message)
        throw e
      }
    })
  }
}
