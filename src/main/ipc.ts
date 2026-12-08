import { BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, shell } from 'electron'
import { channel, type KeywordKind, type MagicWordsApi } from '../shared/api'
import type { PageMeta } from '../core/seo/types'
import { ARTICLE_FORMATS, type ArticleFormat } from '../core/formats'
import { readArticleFile, readPlainFile, writeTextFile } from './files'
import { aiHandlers } from './aiIpc'
import { checksHandlers } from './checksIpc'
import { imagesHandlers } from './imagesIpc'
import type { ImageService } from './images/service'
import type { ChecksService } from './checks/service'
import { exportReport } from './reportExport'
import { EXPORT_FORMATS, exportArticle, type ExportFormat } from './articleExport'
import { loadAppSettings, saveAppSettings, type AppSettings } from './appSettings'
import { deletePrompt, loadSavedPrompts, savePrompt, setDefaultPrompt } from './savedPrompts'
import type { ErrorLog } from './log'
import type { LicenceManager } from './licence'
import { readNotices } from './notices'
import type { Updates } from './updates'
import type { AiService } from './ai/service'
import type { Services } from './services'
import { int, obj, oneOf, str, strList } from './validate'
import { MAX_VERSIONS, type ArticleVersion, type VersionSummary } from './db/library'

const versionSummary = ({ content: _content, ...v }: ArticleVersion): VersionSummary => v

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
    fixedReportFolder?: string
    fixedExportFolder?: string
  } = {}
): void {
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
    openArticleDialog: async () => {
      const path = await openOne('Articles', [
        'txt',
        'docx',
        'doc',
        'rtf',
        'md',
        'html',
        'htm',
        'text'
      ])
      if (!path) return null
      const file = await readArticleFile(path, { pictureFolder: parts.images.folder })
      s.library.pushRecentFile(path)
      return file
    },
    openArticlePath: async (path) => {
      const file = await readArticleFile(str(path, 'path', 2000), {
        pictureFolder: parts.images.folder
      })
      s.library.pushRecentFile(file.path)
      return file
    },
    openCsvDialog: async () => {
      const path = await openOne('CSV files', ['csv', 'txt'])
      if (!path) return null
      const f = await readPlainFile(path)
      return { name: f.name, text: f.text }
    },
    readClipboard: async () => {
      let html = ''
      for (const item of await clipboard.read()) {
        if (item.types.includes('text/html')) {
          html = await (await item.getType('text/html')).text()
          break
        }
      }
      return { text: await clipboard.readText(), html }
    },
    writeClipboard: async (content) => {
      const c = obj(content, 'clipboard')
      const parts: Record<string, string> = { 'text/plain': str(c.text, 'text') }
      if (c.html !== undefined) parts['text/html'] = str(c.html, 'html')
      await clipboard.write([new ClipboardItem(parts)])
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
    savedPrompts: () => loadSavedPrompts(s.library),
    savePrompt: (name, text) => savePrompt(s.library, name, text),
    deletePrompt: (name) => deletePrompt(s.library, name),
    setDefaultPrompt: (name) => setDefaultPrompt(s.library, name),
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
    listVersions: (articleId) =>
      s.library.listVersions(int(articleId, 'articleId', 1)).map(versionSummary),
    getVersion: (id) => s.library.getVersion(int(id, 'id', 1)) ?? null,
    addVersion: (articleId, label, content) => {
      const id = int(articleId, 'articleId', 1)
      if (!s.library.getArticle(id)) throw new Error('That article is no longer in the library.')
      const v = s.library.addVersion(id, str(label, 'label', 200), str(content, 'content'))
      s.library.pruneVersions(id, MAX_VERSIONS)
      return versionSummary(v)
    },
    deleteVersion: (id) => s.library.deleteVersion(int(id, 'id', 1)),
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
