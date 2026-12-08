import { MAX_BULK, type BulkItem } from '../../core/ai/bulkInput'
import { CheckError } from '../../core/checks/errors'
import { parseStructure, readableText } from '../../core/text/markdown'
import { joinInstructions, type Brief } from '../../core/ai/prompts'
import type { ArticleFormat } from '../../core/formats'
import { uniqueness } from '../../core/seo/uniqueness'
import { runGeoCheck } from '../../core/seo/geoCheck'
import { runSeoCheck } from '../../core/seo/seoCheck'
import { EMPTY_META, type PageMeta } from '../../core/seo/types'
import type { Library } from '../db/library'
import { isAiError } from './errors'
import type { GeneratedArticle, TaskOptions } from './tasks'

/** An article is flagged for review when a score is below this. */
export const FLAG_BELOW = 60
/** ...or when this little of it is new compared with another article of the same run (percent). */
export const SIMILAR_BELOW = 40
/** Paid checks: flag an article when this much of it is found on the web (percent)... */
export const PLAGIARISM_FLAG_AT = 15
/** ...or when the AI detector flags this share of its sentences (percent). */
export const AI_FLAG_AT = 50

export type BulkItemStatus = 'queued' | 'writing' | 'checking' | 'done' | 'failed' | 'cancelled'

export interface BulkItemState {
  index: number
  keyword: string
  status: BulkItemStatus
  /** what is being done right now, e.g. "Writing section 3 of 6" */
  step: string
  error?: string
  /** automatic retries used so far */
  retries: number
  articleId?: number
  title?: string
  words?: number
  seo?: number
  geo?: number
  /** paid checks, when the run asked for them: share found on the web, share of sentences flagged */
  webMatch?: number
  aiFlagged?: number
  /** reasons this article needs a human look */
  flags: string[]
  /** this keyword's own custom instructions (from the CSV), if it had any */
  instructions?: string
  costUsd: number
}

export type BulkPhase = 'idle' | 'running' | 'paused' | 'stopped' | 'finished'

export interface BulkState {
  phase: BulkPhase
  /** why the run stopped by itself, when it did */
  stopReason?: string
  items: BulkItemState[]
  costUsd: number
  maxCostUsd: number
  /** which paid checks this run uses (off unless the user asked for them) */
  paid: PaidChoice
  /** the custom instructions for every article of the run, if any */
  instructions?: string
}

export interface PaidChoice {
  plagiarism: boolean
  detect: boolean
}

/** What the runner needs from the paid-check layer. It must never retry a paid request. */
export interface PaidChecker {
  plagiarism(
    req: { text: string; articleId: number; projectId: number },
    signal?: AbortSignal
  ): Promise<{ percentMatched: number; testMode: boolean }>
  detect(
    req: { text: string; articleId: number; projectId: number },
    signal?: AbortSignal
  ): Promise<{ flaggedPercent: number }>
}

export interface BulkDefaults {
  audience: string
  tone: string
  words: number
  /** format for items whose row does not name one */
  format?: ArticleFormat
  /** custom instructions for every article; a row's own are added after them */
  instructions?: string
}

export interface BulkStart {
  items: BulkItem[]
  defaults: BulkDefaults
  projectId: number
  /** stop the run once this much has been spent (0 = no limit) */
  maxCostUsd?: number
  /** paid checks to run on every article; both off by default */
  paid?: Partial<PaidChoice>
}

/** The one thing the runner needs from the AI layer. */
export interface ArticleGenerator {
  generateArticle(
    input: { brief: Brief; onStep?: (label: string) => void },
    opts?: TaskOptions
  ): Promise<GeneratedArticle>
}

export interface BulkDeps {
  generator: ArticleGenerator
  library: Library
  protectedFor(projectId: number): string[]
  onUpdate?: (state: BulkState) => void
  /** waits between automatic retries; replaced in tests */
  sleep?: (ms: number) => Promise<void>
}

const MAX_AUTO_RETRIES = 2
/** problems that every remaining item would hit too: stop instead of failing them all */
const HALTING = new Set(['no-key', 'auth', 'billing', 'spend-limit'])
const RETRYABLE = new Set(['rate-limit', 'overloaded', 'network', 'bad-reply'])

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export class BulkRunner {
  private items: BulkItemState[] = []
  private phase: BulkPhase = 'idle'
  private stopReason: string | undefined
  private maxCost = 0
  private paid: PaidChoice = { plagiarism: false, detect: false }
  private paidChecker: PaidChecker | null = null
  /** paid checks that hit a problem every article would hit (no key, no credits): off for the run */
  private paidOff = new Set<keyof PaidChoice>()
  private projectId = 0
  private defaults: BulkDefaults = { audience: '', tone: '', words: 1000 }
  private inputs: BulkItem[] = []
  private contents = new Map<number, string>()
  private abort: AbortController | null = null
  private cancelled = false
  private paused = false
  private resumeGate: (() => void) | null = null
  private loopPromise: Promise<void> | null = null

  constructor(private readonly deps: BulkDeps) {}

  state(): BulkState {
    return {
      phase: this.phase,
      stopReason: this.stopReason,
      items: this.items.map((i) => ({ ...i, flags: [...i.flags] })),
      costUsd: Math.round(this.items.reduce((n, i) => n + i.costUsd, 0) * 1e6) / 1e6,
      maxCostUsd: this.maxCost,
      paid: { ...this.paid },
      instructions: this.defaults.instructions
    }
  }

  /** The paid checks are optional: without a checker, asking for them is an error. */
  setPaidChecker(checker: PaidChecker | null): void {
    this.paidChecker = checker
  }

  private emit(): void {
    this.deps.onUpdate?.(this.state())
  }

  /** Resolves when the loop ends (finished, stopped or cancelled). Mainly for tests. */
  whenIdle(): Promise<BulkState> {
    return (this.loopPromise ?? Promise.resolve()).then(() => this.state())
  }

  start(input: BulkStart): void {
    if (this.phase === 'running' || this.phase === 'paused')
      throw new Error('A bulk run is already in progress.')
    const items = input.items.filter((i) => i.keyword.trim())
    if (items.length === 0) throw new Error('Add at least one keyword.')
    if (items.length > MAX_BULK)
      throw new Error(
        `A run can write at most ${MAX_BULK} articles. Remove ${items.length - MAX_BULK}.`
      )
    this.inputs = items
    this.defaults = input.defaults
    this.projectId = input.projectId
    this.maxCost = Math.max(0, input.maxCostUsd ?? 0)
    this.paid = { plagiarism: input.paid?.plagiarism === true, detect: input.paid?.detect === true }
    if ((this.paid.plagiarism || this.paid.detect) && !this.paidChecker)
      throw new Error('Paid checks are not available.')
    this.paidOff.clear()
    this.contents.clear()
    this.cancelled = false
    this.paused = false
    this.stopReason = undefined
    this.items = items.map((i, index) => ({
      index,
      keyword: i.keyword.trim(),
      status: 'queued',
      step: '',
      retries: 0,
      flags: [],
      costUsd: 0,
      instructions: i.instructions
    }))
    this.begin()
  }

  private begin(): void {
    this.phase = 'running'
    this.abort = new AbortController()
    this.emit()
    this.loopPromise = this.loop().catch((e) => {
      // a bug must not leave the run looking busy forever
      this.stopReason = e instanceof Error ? e.message : String(e)
      this.phase = 'stopped'
      this.emit()
    })
  }

  /** Pauses after the article being written finishes: a request in flight cannot be paused. */
  pause(): void {
    if (this.phase !== 'running') return
    this.paused = true
    this.phase = 'paused'
    this.emit()
  }

  /** Continues a paused run, or restarts a run that stopped on its own (after the cause is fixed). */
  resume(): void {
    if (this.phase === 'paused') {
      this.paused = false
      this.phase = 'running'
      this.resumeGate?.()
      this.resumeGate = null
      this.emit()
    } else if (this.phase === 'stopped' && this.items.some((i) => i.status === 'queued')) {
      this.stopReason = undefined
      this.begin()
    }
  }

  cancel(): void {
    if (this.phase !== 'running' && this.phase !== 'paused') return
    this.cancelled = true
    this.abort?.abort()
    this.resume() // release a paused loop so it can see the cancellation
  }

  /** Put failed items back in the queue. */
  retryFailed(): void {
    let any = false
    for (const i of this.items) {
      if (i.status === 'failed') {
        i.status = 'queued'
        i.error = undefined
        i.retries = 0
        i.step = ''
        any = true
      }
    }
    if (!any) return
    if (this.phase === 'finished' || this.phase === 'stopped') {
      this.cancelled = false
      this.stopReason = undefined
      this.begin()
    } else this.emit()
  }

  private async loop(): Promise<void> {
    for (;;) {
      if (this.cancelled) break
      if (this.paused) await new Promise<void>((resolve) => (this.resumeGate = resolve))
      if (this.cancelled) break
      const next = this.items.find((i) => i.status === 'queued')
      if (!next) break
      if (this.maxCost > 0 && this.state().costUsd >= this.maxCost) {
        return this.stop('The budget you set for this run has been reached.')
      }
      const halted = await this.process(next)
      if (halted) return this.stop(halted)
    }
    if (this.cancelled) {
      for (const i of this.items) {
        if (i.status === 'queued' || i.status === 'writing' || i.status === 'checking') {
          i.status = 'cancelled'
          i.step = ''
        }
      }
    }
    this.phase = 'finished'
    this.emit()
  }

  private stop(reason: string): void {
    this.stopReason = reason
    this.phase = 'stopped'
    this.emit()
  }

  /** Returns a reason if the whole run should stop. */
  private async process(item: BulkItemState): Promise<string | null> {
    const input = this.inputs[item.index] as BulkItem
    const brief: Brief = {
      keyword: item.keyword,
      secondary: [],
      audience: input.audience ?? this.defaults.audience,
      tone: input.tone ?? this.defaults.tone,
      words: input.words ?? this.defaults.words,
      format: input.format ?? this.defaults.format,
      instructions: joinInstructions(this.defaults.instructions, input.instructions)
    }
    item.status = 'writing'
    item.error = undefined
    this.emit()
    const sleep = this.deps.sleep ?? defaultSleep

    for (let attempt = 0; ; attempt++) {
      try {
        const article = await this.deps.generator.generateArticle(
          {
            brief,
            onStep: (label) => {
              item.step = label
              this.emit()
            }
          },
          {
            projectId: this.projectId,
            signal: this.abort?.signal,
            protectedPhrases: this.deps.protectedFor(this.projectId)
          }
        )
        item.status = 'checking'
        item.step = 'Checking'
        this.emit()
        const saved = this.finish(item, brief, article)
        await this.paidChecks(item, saved, article.markdown)
        item.status = 'done'
        item.step = ''
        this.emit()
        return null
      } catch (e) {
        if (!isAiError(e)) {
          item.status = 'failed'
          item.error = e instanceof Error ? e.message : String(e)
          item.step = ''
          this.emit()
          return null
        }
        if (e.code === 'cancelled' || this.cancelled) {
          item.status = 'cancelled'
          item.step = ''
          this.emit()
          return null
        }
        if (HALTING.has(e.code)) {
          item.status = 'failed'
          item.error = e.message
          item.step = ''
          this.emit()
          return e.message
        }
        if (RETRYABLE.has(e.code) && attempt < MAX_AUTO_RETRIES) {
          item.retries = attempt + 1
          item.step = `Retrying (${attempt + 1} of ${MAX_AUTO_RETRIES})`
          this.emit()
          await sleep(2000 * (attempt + 1) ** 2)
          continue
        }
        item.status = 'failed'
        item.error = e.message
        item.step = ''
        this.emit()
        return null
      }
    }
  }

  /** The free checks, then save. A flagged article is still saved: the user decides. */
  private finish(item: BulkItemState, brief: Brief, article: GeneratedArticle): number {
    const meta: PageMeta = {
      ...EMPTY_META,
      metaTitle: article.metaTitle,
      metaDescription: article.metaDescription,
      format: brief.format ?? ''
    }
    const keywords = { main: brief.keyword, secondary: [] }
    const seo = runSeoCheck(article.markdown, { keywords, meta })
    const geo = runGeoCheck(article.markdown, { keywords, meta })

    const flags: string[] = [...article.warnings]
    if (seo.score < FLAG_BELOW) flags.push(`SEO score is ${seo.score}`)
    if (geo.score < FLAG_BELOW) flags.push(`AI-search score is ${geo.score}`)
    const failed = [...seo.items, ...geo.items].filter((i) => i.status === 'fail')
    if (failed.length > 0)
      flags.push(
        `Failed: ${failed
          .slice(0, 3)
          .map((f) => f.label)
          .join(', ')}${failed.length > 3 ? '…' : ''}`
      )
    if (article.words < brief.words * 0.7)
      flags.push(`Only ${article.words} words (aimed for ${brief.words})`)
    for (const [i, other] of this.contents) {
      const fresh = uniqueness(article.markdown, other)
      if (fresh < SIMILAR_BELOW) {
        flags.push(
          `Very similar to "${this.items[i]?.title ?? this.items[i]?.keyword}" (only ${Math.round(fresh)}% is new)`
        )
        break
      }
    }

    const saved = this.deps.library.createArticle(
      this.projectId,
      article.title,
      article.markdown,
      meta
    )
    this.contents.set(item.index, article.markdown)
    item.articleId = saved.id
    item.title = article.title
    item.words = article.words
    item.seo = seo.score
    item.geo = geo.score
    item.flags = flags
    item.costUsd = article.costUsd
    this.emit()
    return saved.id
  }

  /**
   * The paid checks the run asked for. The article is already saved, so a problem here only
   * adds a note to it. A paid request is never retried: a reply lost after the service charged
   * would be charged again.
   */
  private async paidChecks(
    item: BulkItemState,
    articleId: number,
    markdown: string
  ): Promise<void> {
    const checker = this.paidChecker
    if (!checker || this.cancelled) return
    const text = readableText(parseStructure(markdown))
    const req = { text, articleId, projectId: this.projectId }
    const signal = this.abort?.signal

    const attempt = async (which: keyof PaidChoice, label: string, run: () => Promise<void>) => {
      if (!this.paid[which] || this.paidOff.has(which) || this.cancelled) return
      item.step = label
      this.emit()
      try {
        await run()
      } catch (e) {
        if (e instanceof CheckError && e.code === 'cancelled') return
        const msg = e instanceof Error ? e.message : String(e)
        item.flags.push(`${label} failed: ${msg}`)
        // every later article would hit the same wall (and some would be charged for it)
        if (e instanceof CheckError && ['no-key', 'auth', 'credits', 'limit'].includes(e.code))
          this.paidOff.add(which)
      }
    }

    await attempt('plagiarism', 'Plagiarism check', async () => {
      const r = await checker.plagiarism(req, signal)
      if (r.testMode) {
        item.flags.push('Plagiarism check ran in test mode, so it says nothing about this article')
        return
      }
      item.webMatch = r.percentMatched
      if (r.percentMatched >= PLAGIARISM_FLAG_AT)
        item.flags.push(`${r.percentMatched}% of the text was found on other web pages`)
    })
    await attempt('detect', 'AI detection', async () => {
      const r = await checker.detect(req, signal)
      item.aiFlagged = r.flaggedPercent
      if (r.flaggedPercent >= AI_FLAG_AT)
        item.flags.push(
          `AI detector flags ${r.flaggedPercent}% of sentences (a guide only: detectors are often wrong)`
        )
    })
  }
}
