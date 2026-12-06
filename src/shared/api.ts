import type { SynonymGroup } from '../core/thesaurus/types'
import type { AppliedToken, Token } from '../core/tokens/types'
import type { SpinnableRange } from '../core/spintax/spinnable'
import type { TemplateData } from '../core/spintax/template'
import type {
  Article,
  ArticleSummary,
  ImportReport,
  Keyword,
  KeywordKind,
  Page,
  Project
} from '../main/db/library'
import type { PageMeta } from '../core/seo/types'
import type { OpenedFile } from '../main/files'
import type { MassRewriteProgress, MassRewriteResult } from '../main/massRewrite'
import type { BulkItem } from '../core/ai/bulkInput'
import type { Brief, DraftPart, EditAction, SpinStrength } from '../core/ai/prompts'
import type {
  MetaResult,
  OutlineSection,
  PhraseIdea,
  ResearchResult,
  ReviewResult
} from '../core/ai/parse'
import type { AiStatus } from '../main/ai/service'
import type { AiProvider } from '../core/ai/models'
import type { AiSettings } from '../main/ai/settings'
import type { BulkDefaults, BulkState } from '../main/ai/bulk'
import type { EditResult, SpinResult } from '../main/ai/tasks'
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
import type { ArticleExportRequest, ExportFormat } from '../main/articleExport'
import type { LicenceStatus } from '../main/licence'
import type { Notice } from '../main/notices'
import type { UpdateStatus } from '../main/updates'
import type { Aspect } from '../core/images/ai'
import type { Orientation, StockPage, StockPhoto, StockProvider } from '../core/images/stock'
import type { ImagePromptResult } from '../core/ai/parse'
import type { GeneratedImage, ImagesStatus } from '../main/images/service'
import type { ImageSettings } from '../main/images/settings'

export type { Article, ArticleSummary, ImportReport, Keyword, KeywordKind, Page, Project }
export type { OpenedFile, MassRewriteProgress, MassRewriteResult, SpinnableRange, Token, PageMeta }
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
  KeyStatus,
  MetaResult,
  OutlineSection,
  PhraseIdea,
  ResearchResult,
  ReviewResult,
  SpinResult,
  SpinStrength
}

export type { AppSettings, ArticleExportRequest, ExportFormat, LicenceStatus, Notice, Theme }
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
  tokenCount: number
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
  | 'fastSpin'
  | 'rewrite'
  | 'massRewrite'
  | 'newArticle'
  | 'formats'
  | 'aiSettings'
  | 'paidChecks'
  | 'toggleLibrary'

export interface MassRewriteRequest {
  text: string
  count: number
  pattern: string
  title: string
  projectId: number
  seed?: string | number
  /** every version must be at least this many percent different from the original (0 = off) */
  minUniqueness?: number
  /** also compare the versions with the saved articles of this project */
  compareLibrary?: boolean
  template?: { data: TemplateData; mode: 'sets' | 'random' }
}

/** What the page may ask the main process to do. Each method is one IPC call. */
export interface MagicWordsApi {
  appInfo(): Promise<AppInfo>

  // thesaurus and fast spin
  lookupSynonyms(word: string): Promise<SynonymGroup[]>
  scanSpinnable(text: string, projectId: number): Promise<SpinnableRange[]>

  // tokens
  applyTokens(text: string, projectId: number): Promise<{ text: string; applied: AppliedToken[] }>
  findToken(phrase: string): Promise<Token | null>
  searchTokens(query: string, limit: number, offset: number): Promise<Page<Token>>
  saveToken(phrase: string, alternatives: string[]): Promise<void>
  deleteToken(phrase: string): Promise<void>
  clearTokens(): Promise<void>
  importTokensDialog(): Promise<ImportReport | null>
  exportTokensDialog(): Promise<string | null>

  // custom synonyms
  addCustomSynonym(word: string, synonym: string): Promise<void>
  searchCustomSynonyms(query: string, limit: number, offset: number): Promise<Page<Token>>
  saveCustomSynonyms(word: string, synonyms: string[]): Promise<void>
  deleteCustomSynonyms(word: string): Promise<void>
  clearCustomSynonyms(): Promise<void>
  /** add many entries at once, merging with any already there */
  addCustomSynonymsMany(
    items: Array<{ phrase: string; alternatives: string[] }>
  ): Promise<ImportReport>
  importCustomSynonymsDialog(): Promise<ImportReport | null>
  exportCustomSynonymsDialog(): Promise<string | null>

  // files
  openArticleDialog(): Promise<OpenedFile | null>
  openArticlePath(path: string): Promise<OpenedFile>
  openCsvDialog(): Promise<{ name: string; text: string } | null>
  saveTextDialog(defaultName: string, content: string): Promise<string | null>
  recentFiles(): Promise<string[]>
  /** save the article as Word, a web page, Markdown, plain text or [spin] tags; null if cancelled */
  exportArticle(req: ArticleExportRequest): Promise<string | null>

  // app settings, about, licences, error log
  appSettings(): Promise<AppSettings>
  saveAppSettings(patch: Partial<AppSettings>): Promise<AppSettings>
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
  aiSpin(req: {
    requestId: string
    projectId: number
    text: string
    strength: SpinStrength
  }): Promise<SpinResult>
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
  }): Promise<MetaResult & { costUsd: number }>
  aiResearch(req: {
    requestId: string
    projectId: number
    seed: string
    audience?: string
    existing?: string[]
  }): Promise<ResearchResult & { costUsd: number }>
  /** phrases with alternatives for My synonyms, to review before adding */
  aiPhrases(req: {
    requestId: string
    projectId: number
    topic?: string
    count: 25 | 50 | 100
    existing?: string[]
  }): Promise<{ phrases: PhraseIdea[]; costUsd: number }>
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

  // mass rewrite
  chooseOutputFolder(): Promise<string | null>
  massRewrite(req: MassRewriteRequest): Promise<MassRewriteResult>
  cancelMassRewrite(): Promise<void>
}

/** Pushed from the main process; not a request/response call. */
export interface MagicWordsEvents {
  onMassProgress(cb: (p: MassRewriteProgress) => void): () => void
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
  scanSpinnable: 0,
  applyTokens: 0,
  findToken: 0,
  searchTokens: 0,
  saveToken: 0,
  deleteToken: 0,
  clearTokens: 0,
  importTokensDialog: 0,
  exportTokensDialog: 0,
  addCustomSynonym: 0,
  searchCustomSynonyms: 0,
  saveCustomSynonyms: 0,
  deleteCustomSynonyms: 0,
  clearCustomSynonyms: 0,
  addCustomSynonymsMany: 0,
  importCustomSynonymsDialog: 0,
  exportCustomSynonymsDialog: 0,
  openArticleDialog: 0,
  openArticlePath: 0,
  openCsvDialog: 0,
  saveTextDialog: 0,
  recentFiles: 0,
  exportArticle: 0,
  appSettings: 0,
  saveAppSettings: 0,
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
  listKeywords: 0,
  addKeyword: 0,
  removeKeyword: 0,
  setMainKeyword: 0,
  spellCheck: 0,
  spellSuggest: 0,
  spellAdd: 0,
  chooseOutputFolder: 0,
  massRewrite: 0,
  cancelMassRewrite: 0,
  aiStatus: 0,
  aiSaveKey: 0,
  aiClearKey: 0,
  aiTestKey: 0,
  aiSaveSettings: 0,
  aiSynonyms: 0,
  aiEdit: 0,
  aiSpin: 0,
  aiTitles: 0,
  aiOutline: 0,
  aiDraft: 0,
  aiMeta: 0,
  aiResearch: 0,
  aiPhrases: 0,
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
export const MASS_PROGRESS_CHANNEL = 'mw:event:massProgress'
export const AI_STREAM_CHANNEL = 'mw:event:aiStream'
export const AI_PROGRESS_CHANNEL = 'mw:event:aiProgress'
export const BULK_CHANNEL = 'mw:event:bulk'
export const COMMAND_CHANNEL = 'mw:event:command'
export const UPDATE_CHANNEL = 'mw:event:update'
