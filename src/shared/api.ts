import type { SynonymGroup } from '../core/thesaurus/types'
import type {
  Article,
  ArticleSummary,
  ArticleVersion,
  Keyword,
  KeywordKind,
  Project,
  VersionSummary
} from '../main/db/library'
import type { PageMeta } from '../core/seo/types'
import type { OpenedFile } from '../main/files'
import type { BulkItem } from '../core/ai/bulkInput'
import type { Brief, DraftPart, EditAction } from '../core/ai/prompts'
import type { MetaResult, OutlineSection, ResearchResult, ReviewResult } from '../core/ai/parse'
import type { AiStatus } from '../main/ai/service'
import type { AiProvider } from '../core/ai/models'
import type { AiSettings } from '../main/ai/settings'
import type { BulkDefaults, BulkState } from '../main/ai/bulk'
import type { ArticleRewriteResult, EditResult } from '../main/ai/tasks'
import type { KeyStatus } from '../main/ai/vault'
import type { CheckEstimate } from '../core/checks/estimate'
import type {
  CheckKind,
  CheckProvider,
  SavedDetection,
  SavedPlagiarism
} from '../core/checks/types'
import type {
  CheckRequest,
  ChecksStatus,
  LocalUniquenessResult,
  SavedChecks
} from '../main/checks/service'
import type { ChecksSettings } from '../main/checks/settings'
import type { AppSettings, Theme } from '../main/appSettings'
import type { SavedPrompt, SavedPrompts } from '../main/savedPrompts'
import type { ArticleExportRequest, ExportFormat } from '../main/articleExport'
import type { LicenceStatus } from '../main/licence'
import type { Notice } from '../main/notices'
import type { UpdateStatus } from '../main/updates'
import type { Aspect } from '../core/images/ai'
import type { Orientation, StockPage, StockPhoto, StockProvider } from '../core/images/stock'
import type { ImagePromptResult } from '../core/ai/parse'
import type { GeneratedImage, ImagesStatus } from '../main/images/service'
import type { ImageSettings } from '../main/images/settings'

export type { Article, ArticleSummary, Keyword, KeywordKind, Project }
export type { ArticleVersion, VersionSummary }
export type { OpenedFile, PageMeta }
export type {
  CheckEstimate,
  CheckKind,
  CheckProvider,
  CheckRequest,
  ChecksSettings,
  ChecksStatus,
  LocalUniquenessResult,
  SavedChecks,
  SavedDetection,
  SavedPlagiarism
}
export type {
  AiSettings,
  AiStatus,
  BulkDefaults,
  BulkItem,
  BulkState,
  Brief,
  DraftPart,
  EditAction,
  EditResult,
  ArticleRewriteResult,
  KeyStatus,
  MetaResult,
  OutlineSection,
  ResearchResult,
  ReviewResult
}

export type {
  AppSettings,
  ArticleExportRequest,
  ExportFormat,
  LicenceStatus,
  Notice,
  SavedPrompt,
  SavedPrompts,
  Theme
}
export type { UpdateStatus }
export type {
  Aspect,
  GeneratedImage,
  ImagePromptResult,
  ImageSettings,
  ImagesStatus,
  Orientation,
  StockPage,
  StockPhoto,
  StockProvider
}

export interface AppInfo {
  name: string
  version: string
  platform: string
  electron: string
  chrome: string
  node: string
  arch: string
  thesaurus: Record<string, string>
  /** where projects, settings and keys are kept */
  dataFolder: string
  logFile: string
}

/** What the menu bar asks the page to do. */
export type AppCommand =
  | 'open'
  | 'paste'
  | 'save'
  | 'saveLibrary'
  | 'export'
  | 'settings'
  | 'shortcuts'
  | 'about'
  | 'licences'
  | 'rewrite'
  | 'newArticle'
  | 'formats'
  | 'aiSettings'
  | 'paidChecks'
  | 'toggleLibrary'

/** What the page may ask the main process to do. Each method is one IPC call. */
export interface MagicWordsApi {
  appInfo(): Promise<AppInfo>

  // thesaurus
  lookupSynonyms(word: string): Promise<SynonymGroup[]>

  // files
  openArticleDialog(): Promise<OpenedFile | null>
  openArticlePath(path: string): Promise<OpenedFile>
  /** a CSV or text file of keywords for Bulk */
  openCsvDialog(): Promise<{ name: string; text: string } | null>
  saveTextDialog(defaultName: string, content: string): Promise<string | null>
  /** the clipboard's text and, when it has some, its HTML (copied from a web page or Word) */
  readClipboard(): Promise<{ text: string; html: string }>
  /** put formatted text on the clipboard: other apps paste the HTML, plain editors the text */
  writeClipboard(content: { text: string; html?: string }): Promise<void>
  recentFiles(): Promise<string[]>
  /** save the article as Word, a web page, Markdown or plain text; null if cancelled */
  exportArticle(req: ArticleExportRequest): Promise<string | null>

  // app settings, about, licences, error log
  appSettings(): Promise<AppSettings>
  saveAppSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  /** saved custom instructions for the AI */
  savedPrompts(): Promise<SavedPrompts>
  /** save under a name, replacing a prompt with the same name */
  savePrompt(name: string, text: string): Promise<SavedPrompts>
  deletePrompt(name: string): Promise<SavedPrompts>
  /** null: no default */
  setDefaultPrompt(name: string | null): Promise<SavedPrompts>
  notices(): Promise<Notice[]>
  openDataFolder(): Promise<void>
  openLog(): Promise<void>
  /** an error in the page, for the error log (message and stack only, never article text) */
  logError(message: string, detail: string): Promise<void>
  licenceStatus(): Promise<LicenceStatus>
  licenceActivate(key: string): Promise<LicenceStatus>
  licenceRemove(): Promise<LicenceStatus>
  updateStatus(): Promise<UpdateStatus>
  updateCheck(): Promise<UpdateStatus>
  updateInstall(): Promise<void>

  // library
  listProjects(): Promise<Project[]>
  createProject(name: string): Promise<Project>
  deleteProject(id: number): Promise<void>
  listArticles(projectId: number): Promise<ArticleSummary[]>
  getArticle(id: number): Promise<Article | null>
  saveArticle(a: {
    id?: number
    projectId: number
    title: string
    content: string
    meta?: Partial<PageMeta>
  }): Promise<Article>
  deleteArticle(id: number): Promise<void>
  /** earlier versions kept with a saved article, oldest first (without their text) */
  listVersions(articleId: number): Promise<VersionSummary[]>
  getVersion(id: number): Promise<ArticleVersion | null>
  /** keep the text as a version of the article; only the newest MAX_VERSIONS are kept */
  addVersion(articleId: number, label: string, content: string): Promise<VersionSummary>
  deleteVersion(id: number): Promise<void>
  listKeywords(projectId: number): Promise<Keyword[]>
  addKeyword(projectId: number, kind: KeywordKind, keyword: string): Promise<boolean>
  removeKeyword(id: number): Promise<void>
  /** the single main keyword of a project; an empty string clears it */
  setMainKeyword(projectId: number, keyword: string): Promise<void>

  // spell check
  spellCheck(words: string[]): Promise<string[]>
  spellSuggest(word: string): Promise<string[]>
  spellAdd(word: string): Promise<void>

  // AI (Claude). Every job carries a requestId so the page can follow and cancel it.
  aiStatus(): Promise<AiStatus>
  /** save the key encrypted, or (sessionOnly) keep it in memory until MagicWords closes */
  aiSaveKey(provider: AiProvider, key: string, sessionOnly: boolean): Promise<KeyStatus>
  aiClearKey(provider: AiProvider): Promise<KeyStatus>
  /** a tiny request to the company's cheapest model, to prove the key works */
  aiTestKey(provider: AiProvider): Promise<{ model: string; costUsd: number }>
  aiSaveSettings(patch: Partial<AiSettings>): Promise<AiSettings>
  aiSynonyms(req: {
    sentence: string
    word: string
    projectId: number
  }): Promise<{ synonyms: string[]; costUsd: number }>
  aiEdit(req: {
    requestId: string
    projectId: number
    text: string
    action: EditAction
    tone?: string
  }): Promise<EditResult>
  /** rewrite the whole article part by part; nothing is changed until the page applies it */
  aiRewriteArticle(req: {
    requestId: string
    projectId: number
    text: string
    action: EditAction
    tone?: string
    /** custom instructions, added to the prompt for every part */
    instructions?: string
  }): Promise<ArticleRewriteResult>
  aiTitles(req: {
    requestId: string
    projectId: number
    brief: Brief
  }): Promise<{ titles: string[]; costUsd: number }>
  aiOutline(req: {
    requestId: string
    projectId: number
    brief: Brief
    title: string
    sections: number
  }): Promise<{ outline: OutlineSection[]; costUsd: number }>
  aiDraft(req: {
    requestId: string
    projectId: number
    brief: Brief
    title: string
    outline: OutlineSection[]
    part: DraftPart
    written: string
  }): Promise<{ text: string; costUsd: number }>
  aiMeta(req: {
    requestId: string
    projectId: number
    title: string
    keyword: string
    article: string
    /** the article's custom instructions, if any */
    instructions?: string
  }): Promise<MetaResult & { costUsd: number }>
  aiResearch(req: {
    requestId: string
    projectId: number
    seed: string
    audience?: string
    existing?: string[]
  }): Promise<ResearchResult & { costUsd: number }>
  aiReview(req: {
    requestId: string
    projectId: number
    article: string
    keyword?: string
  }): Promise<ReviewResult & { costUsd: number }>
  aiCancel(requestId: string): Promise<void>

  // paid checks: web plagiarism and AI detection (the user's own keys with other services)
  checksStatus(): Promise<ChecksStatus>
  checksSaveSettings(patch: Partial<ChecksSettings>): Promise<ChecksSettings>
  checksSaveKey(provider: CheckProvider, key: string, sessionOnly: boolean): Promise<KeyStatus>
  checksClearKey(provider: CheckProvider): Promise<KeyStatus>
  /** a free balance lookup that proves the key works; returns a sentence to show */
  checksTestKey(provider: CheckProvider, requestId: string): Promise<string>
  /** `input` is the text, or just its number of words */
  checksEstimate(
    kind: CheckKind,
    input: string | number,
    provider?: CheckProvider
  ): Promise<CheckEstimate>
  checksRunPlagiarism(req: CheckRequest): Promise<SavedPlagiarism>
  checksRunDetection(req: CheckRequest): Promise<SavedDetection>
  checksCancel(requestId: string): Promise<void>
  /** the newest saved results for a library article */
  checksSaved(articleId: number): Promise<SavedChecks>
  checksSaveReport(req: {
    articleId: number
    projectId: number
    text: string
    reportJson: string
  }): Promise<void>
  checksLocalUniqueness(
    projectId: number,
    text: string,
    excludeArticleId: number
  ): Promise<LocalUniquenessResult | null>
  /** save the quality report as a web page or PDF; the path, or null if cancelled */
  reportExport(html: string, name: string, format: 'html' | 'pdf'): Promise<string | null>

  // pictures: Unsplash and Pexels (the user's own free keys) and AI pictures (OpenAI or Google)
  imagesStatus(): Promise<ImagesStatus>
  imagesSaveSettings(patch: Partial<ImageSettings>): Promise<ImageSettings>
  imagesSaveKey(provider: StockProvider, key: string, sessionOnly: boolean): Promise<KeyStatus>
  imagesClearKey(provider: StockProvider): Promise<KeyStatus>
  /** a one-photo search that proves the key works; returns a sentence to show */
  imagesTestKey(provider: StockProvider, requestId: string): Promise<string>
  imagesSearch(req: {
    requestId: string
    provider: StockProvider
    query: string
    page: number
    orientation: Orientation
  }): Promise<StockPage>
  /** tell the photo site a photo was used (Unsplash asks for this) */
  imagesUsed(provider: StockProvider, downloadLocation: string): Promise<void>
  /** an AI suggestion for a passage: a picture description, search words and alt text */
  imagesSuggest(req: {
    requestId: string
    projectId: number
    passage: string
    title?: string
    keyword?: string
  }): Promise<ImagePromptResult & { costUsd: number }>
  /** dollars the next AI picture will cost with the saved settings */
  imagesEstimate(aspect?: Aspect): Promise<number>
  imagesGenerate(req: {
    requestId: string
    projectId: number
    prompt: string
    aspect: Aspect
  }): Promise<GeneratedImage>
  /** write a made picture to the images folder; returns the address for the article */
  imagesSave(id: string, alt: string): Promise<{ src: string; path: string }>

  // bulk article generator (at most 50 per run)
  bulkStart(req: {
    items: BulkItem[]
    defaults: BulkDefaults
    projectId: number
    maxCostUsd?: number
    /** paid checks to run on every article; off unless asked for */
    paid?: { plagiarism: boolean; detect: boolean }
  }): Promise<BulkState>
  bulkPause(): Promise<BulkState>
  bulkResume(): Promise<BulkState>
  bulkCancel(): Promise<BulkState>
  bulkRetryFailed(): Promise<BulkState>
  bulkState(): Promise<BulkState>
}

/** Pushed from the main process; not a request/response call. */
export interface MagicWordsEvents {
  /** text of an AI request so far, as it is written */
  onAiStream(cb: (e: { requestId: string; soFar: string }) => void): () => void
  onAiProgress(cb: (e: { requestId: string; done: number; total: number }) => void): () => void
  onBulkUpdate(cb: (s: BulkState) => void): () => void
  /** a menu bar choice */
  onCommand(cb: (command: AppCommand) => void): () => void
  onUpdateStatus(cb: (s: UpdateStatus) => void): () => void
  /** Absolute path of a file dropped onto the window. */
  pathForFile(file: File): string
}

/**
 * Every API method name. The `satisfies` makes TypeScript fail if one is added to or removed
 * from MagicWordsApi without updating this list, so the preload can never drift from the API.
 */
const names = {
  appInfo: 0,
  lookupSynonyms: 0,
  openArticleDialog: 0,
  openArticlePath: 0,
  openCsvDialog: 0,
  saveTextDialog: 0,
  readClipboard: 0,
  writeClipboard: 0,
  recentFiles: 0,
  exportArticle: 0,
  appSettings: 0,
  saveAppSettings: 0,
  savedPrompts: 0,
  savePrompt: 0,
  deletePrompt: 0,
  setDefaultPrompt: 0,
  notices: 0,
  openDataFolder: 0,
  openLog: 0,
  logError: 0,
  licenceStatus: 0,
  licenceActivate: 0,
  licenceRemove: 0,
  updateStatus: 0,
  updateCheck: 0,
  updateInstall: 0,
  listProjects: 0,
  createProject: 0,
  deleteProject: 0,
  listArticles: 0,
  getArticle: 0,
  saveArticle: 0,
  deleteArticle: 0,
  listVersions: 0,
  getVersion: 0,
  addVersion: 0,
  deleteVersion: 0,
  listKeywords: 0,
  addKeyword: 0,
  removeKeyword: 0,
  setMainKeyword: 0,
  spellCheck: 0,
  spellSuggest: 0,
  spellAdd: 0,
  aiStatus: 0,
  aiSaveKey: 0,
  aiClearKey: 0,
  aiTestKey: 0,
  aiSaveSettings: 0,
  aiSynonyms: 0,
  aiEdit: 0,
  aiRewriteArticle: 0,
  aiTitles: 0,
  aiOutline: 0,
  aiDraft: 0,
  aiMeta: 0,
  aiResearch: 0,
  aiReview: 0,
  aiCancel: 0,
  bulkStart: 0,
  bulkPause: 0,
  bulkResume: 0,
  bulkCancel: 0,
  bulkRetryFailed: 0,
  bulkState: 0,
  checksStatus: 0,
  checksSaveSettings: 0,
  checksSaveKey: 0,
  checksClearKey: 0,
  checksTestKey: 0,
  checksEstimate: 0,
  checksRunPlagiarism: 0,
  checksRunDetection: 0,
  checksCancel: 0,
  checksSaved: 0,
  checksSaveReport: 0,
  checksLocalUniqueness: 0,
  reportExport: 0,
  imagesStatus: 0,
  imagesSaveSettings: 0,
  imagesSaveKey: 0,
  imagesClearKey: 0,
  imagesTestKey: 0,
  imagesSearch: 0,
  imagesUsed: 0,
  imagesSuggest: 0,
  imagesEstimate: 0,
  imagesGenerate: 0,
  imagesSave: 0
} satisfies Record<keyof MagicWordsApi, 0>

export const API_METHODS = Object.keys(names) as Array<keyof MagicWordsApi>
export const channel = (method: string): string => `mw:${method}`
export const AI_STREAM_CHANNEL = 'mw:event:aiStream'
export const AI_PROGRESS_CHANNEL = 'mw:event:aiProgress'
export const BULK_CHANNEL = 'mw:event:bulk'
export const COMMAND_CHANNEL = 'mw:event:command'
export const UPDATE_CHANNEL = 'mw:event:update'
