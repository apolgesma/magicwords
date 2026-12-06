import { CheckError } from '../../core/checks/errors'
import { estimateCheck, type CheckEstimate } from '../../core/checks/estimate'
import {
  ALL_PROVIDERS,
  PROVIDER_NAMES,
  textHash,
  type CheckKind,
  type CheckProvider,
  type DetectProvider,
  type DetectionResult,
  type PlagiarismProvider,
  type PlagiarismResult,
  type SavedDetection,
  type SavedPlagiarism
} from '../../core/checks/types'
import { uniqueness } from '../../core/seo/uniqueness'
import { plainWithMap } from '../../core/spintax/plain'
import { wordList } from '../../core/text/readability'
import type { CheckSpend, Library } from '../db/library'
import { monthStartIso } from '../ai/client'
import type { PaidChecker } from '../ai/bulk'
import type { KeyStatus, KeyVault } from '../ai/vault'
import { CheckProviders, type Credentials } from './providers'
import { loadChecksSettings, saveChecksSettings, type ChecksSettings } from './settings'

/** Shortest texts worth sending: a few words cannot be meaningfully compared or scored. */
export const MIN_WORDS: Record<CheckKind, number> = { plagiarism: 15, detect: 50 }
/** GPTZero rejects more than this, and no check here needs more. */
export const MAX_CHARS = 150_000

export interface ChecksStatus {
  settings: ChecksSettings
  keys: Record<CheckProvider, KeyStatus>
  spend: CheckSpend
  month: string
}

export interface CheckRequest {
  requestId: string
  /** the text to check: the article's readable text with spins resolved */
  text: string
  /** the library article it belongs to, 0 if none */
  articleId: number
  projectId: number
  provider?: CheckProvider
}

export interface SavedChecks {
  plagiarism: SavedPlagiarism | null
  detection: SavedDetection | null
}

export interface LocalUniquenessResult {
  percentNew: number
  comparedWith: string
}

export interface ChecksServiceDeps {
  library: Library
  vaults: Record<CheckProvider, KeyVault>
  providers: CheckProviders
}

/** The paid checks: keys, settings, running a check, and keeping the results. */
export class ChecksService {
  private readonly active = new Map<string, AbortController>()

  constructor(private readonly deps: ChecksServiceDeps) {}

  get vaults(): Record<CheckProvider, KeyVault> {
    return this.deps.vaults
  }

  // ------------------------------------------------------------- status and settings

  settings(): ChecksSettings {
    return loadChecksSettings(this.deps.library)
  }

  status(): ChecksStatus {
    const since = monthStartIso()
    return {
      settings: this.settings(),
      keys: Object.fromEntries(
        ALL_PROVIDERS.map((p) => [p, this.deps.vaults[p].status()])
      ) as Record<CheckProvider, KeyStatus>,
      spend: this.deps.library.checkSpendSince(since),
      month: since.slice(0, 7)
    }
  }

  saveSettings(patch: unknown): ChecksSettings {
    return saveChecksSettings(this.deps.library, patch)
  }

  // ------------------------------------------------------------------------ keys

  private credentials(provider: CheckProvider): Credentials {
    const key = this.deps.vaults[provider].get()
    if (!key)
      throw new CheckError(
        'no-key',
        `Add your ${PROVIDER_NAMES[provider]} key in Paid checks settings first.`
      )
    return { key, username: this.settings().copyscapeUsername }
  }

  /** Makes a free request (a balance lookup) to see that the key and account work. */
  async test(provider: CheckProvider, requestId: string): Promise<string> {
    return this.track(requestId, (signal) =>
      this.deps.providers.test(provider, this.credentials(provider), signal)
    )
  }

  // ---------------------------------------------------------------------- estimates

  /** `input` is the text to be checked, or just its number of words. */
  estimate(kind: CheckKind, input: string | number, provider?: CheckProvider): CheckEstimate {
    const s = this.settings()
    const p = provider ?? (kind === 'plagiarism' ? s.plagiarismProvider : s.detectProvider)
    const words =
      typeof input === 'number' ? Math.max(0, Math.floor(input)) : wordList(input).length
    return estimateCheck(kind, p, words, {
      maxSpendUsd: s.maxSpendUsd,
      testMode: p === 'copyscape' && s.copyscapeTestMode
    })
  }

  // ------------------------------------------------------------------ running checks

  private prepare(kind: CheckKind, text: string): { words: number; hash: string } {
    const t = text.trim()
    const words = wordList(t).length
    if (t.length > MAX_CHARS)
      throw new CheckError(
        'too-long',
        `This text is too long to check in one go (the limit is ${MAX_CHARS.toLocaleString('en-US')} characters).`
      )
    if (words < MIN_WORDS[kind])
      throw new CheckError(
        'too-short',
        `There are only ${words} words. ${kind === 'detect' ? 'AI detection needs at least' : 'A plagiarism check needs at least'} ${MIN_WORDS[kind]}.`
      )
    return { words, hash: textHash(text) }
  }

  async runPlagiarism(req: CheckRequest): Promise<SavedPlagiarism> {
    const s = this.settings()
    const provider = (req.provider ?? s.plagiarismProvider) as PlagiarismProvider
    if (provider !== 'copyscape' && provider !== 'originality')
      throw new CheckError('bad-request', 'That service cannot check for plagiarism.')
    const { words, hash } = this.prepare('plagiarism', req.text)
    const creds = this.credentials(provider)
    const testMode = provider === 'copyscape' && s.copyscapeTestMode
    const result = await this.track(req.requestId, (signal) =>
      this.deps.providers.plagiarism(provider, req.text, creds, {
        signal,
        testMode,
        maxSpendUsd: s.maxSpendUsd
      })
    )
    return this.keep(
      'plagiarism',
      req,
      provider,
      words,
      hash,
      result.costUsd,
      result.credits,
      result
    )
  }

  async runDetection(req: CheckRequest): Promise<SavedDetection> {
    const s = this.settings()
    const provider = (req.provider ?? s.detectProvider) as DetectProvider
    if (provider !== 'originality' && provider !== 'gptzero')
      throw new CheckError('bad-request', 'That service cannot detect AI writing.')
    const { words, hash } = this.prepare('detect', req.text)
    const creds = this.credentials(provider)
    const result = await this.track(req.requestId, (signal) =>
      this.deps.providers.detect(provider, req.text, creds, {
        signal,
        originalityModel: s.originalityModel
      })
    )
    return this.keep('detect', req, provider, words, hash, null, result.credits, result)
  }

  /** Saves the result straight away: the service has already charged for it. */
  private keep<R extends PlagiarismResult | DetectionResult>(
    kind: 'plagiarism' | 'detect',
    req: CheckRequest,
    provider: CheckProvider,
    words: number,
    hash: string,
    costUsd: number | null,
    credits: number | null,
    result: R
  ): { stamp: { at: string; hash: string }; text: string; result: R } {
    const at = new Date().toISOString()
    this.deps.library.saveCheckRun({
      articleId: req.articleId,
      projectId: req.projectId,
      kind,
      provider,
      hash,
      words,
      costUsd,
      credits,
      text: req.text,
      result: JSON.stringify(result)
    })
    return { stamp: { at, hash }, text: req.text, result }
  }

  cancel(requestId: string): void {
    this.active.get(requestId)?.abort()
  }

  /** The paid checks as the bulk generator uses them (the settings pick the providers). */
  paidChecker(): PaidChecker {
    const id = (): string => `bulk-${Math.random().toString(36).slice(2)}`
    const run = async <T>(p: Promise<T>, signal?: AbortSignal, requestId?: string): Promise<T> => {
      const onAbort = (): void => this.cancel(requestId ?? '')
      signal?.addEventListener('abort', onAbort, { once: true })
      try {
        return await p
      } finally {
        signal?.removeEventListener('abort', onAbort)
      }
    }
    return {
      plagiarism: async (req, signal) => {
        const requestId = id()
        const r = await run(this.runPlagiarism({ ...req, requestId }), signal, requestId)
        return { percentMatched: r.result.percentMatched, testMode: r.result.testMode }
      },
      detect: async (req, signal) => {
        const requestId = id()
        const r = await run(this.runDetection({ ...req, requestId }), signal, requestId)
        return { flaggedPercent: r.result.flaggedPercent }
      }
    }
  }

  private async track<T>(requestId: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const ctrl = new AbortController()
    this.active.set(requestId, ctrl)
    try {
      return await fn(ctrl.signal)
    } finally {
      this.active.delete(requestId)
    }
  }

  // ---------------------------------------------------------------- saved results

  /** The newest saved plagiarism and detection results for a library article. */
  saved(articleId: number): SavedChecks {
    const load = <R>(
      kind: 'plagiarism' | 'detect'
    ): { stamp: { at: string; hash: string }; text: string; result: R } | null => {
      const row = articleId > 0 ? this.deps.library.latestCheckRun(articleId, kind) : null
      if (!row) return null
      try {
        return {
          stamp: { at: row.at, hash: row.hash },
          text: row.text,
          result: JSON.parse(row.result) as R
        }
      } catch {
        return null
      }
    }
    return {
      plagiarism: load<PlagiarismResult>('plagiarism'),
      detection: load<DetectionResult>('detect')
    }
  }

  /** Keeps a copy of a quality report with the article, so it can be compared later. */
  saveReport(input: {
    articleId: number
    projectId: number
    text: string
    reportJson: string
  }): void {
    this.deps.library.saveCheckRun({
      articleId: input.articleId,
      projectId: input.projectId,
      kind: 'report',
      provider: 'quality',
      hash: textHash(input.text),
      words: wordList(input.text).length,
      costUsd: null,
      credits: null,
      text: '',
      result: input.reportJson
    })
  }

  // ---------------------------------------------------------------- local uniqueness

  /** How much of `text` is new compared with the project's other saved articles (worst case). */
  localUniqueness(
    projectId: number,
    text: string,
    excludeArticleId: number
  ): LocalUniquenessResult | null {
    const { library } = this.deps
    let worst: LocalUniquenessResult | null = null
    for (const a of library.listArticles(projectId).slice(0, 300)) {
      if (a.id === excludeArticleId) continue
      const other = library.getArticle(a.id)
      if (!other) continue
      const fresh = uniqueness(text, plainWithMap(other.content).text)
      if (!worst || fresh < worst.percentNew)
        worst = { percentNew: Math.round(fresh), comparedWith: `“${a.title}”` }
    }
    return worst
  }
}
