import type { AiProvider, ModelInfo, ProviderInfo } from '../../core/ai/models'
import { AI_PROVIDERS, MODELS, PROVIDERS, providerOf } from '../../core/ai/models'
import type { AiUsageSummary, Library } from '../db/library'
import { BulkRunner, type BulkState } from './bulk'
import { AiClient, monthStartIso, type RunOptions } from './client'
import type { FetchLike } from './providers'
import { loadAiSettings, saveAiSettings, type AiSettings } from './settings'
import { AiTasks, type TaskOptions } from './tasks'
import { LibraryUsageSink } from './usage'
import type { KeyStatus, KeyVault } from './vault'

export interface AiStatus {
  /** one key per company */
  keys: Record<AiProvider, KeyStatus>
  providers: Record<AiProvider, ProviderInfo>
  /** every company whose model is chosen in settings has a key: the AI features can be used */
  ready: boolean
  /** the companies whose key is missing for the chosen models, for example ["OpenAI"] */
  missing: string[]
  settings: AiSettings
  models: readonly ModelInfo[]
  /** dollars spent on AI this month, and the details */
  usage: AiUsageSummary
  /** the month the usage covers, as YYYY-MM */
  month: string
}

export interface AiEvents {
  /** text of a request so far, for showing it as it is written */
  stream(e: { requestId: string; soFar: string }): void
  /** progress of a request made of several steps */
  progress(e: { requestId: string; done: number; total: number }): void
  bulk(state: BulkState): void
}

export interface AiServiceDeps {
  library: Library
  vaults: Record<AiProvider, KeyVault>
  events: AiEvents
  /** only the headless self-test sets these */
  baseURL?: string
  baseURLs?: Partial<Record<'openai' | 'google', string>>
  fetch?: FetchLike
  maxRetries?: number
}

/** Everything the AI features need, wired together. */
export class AiService {
  readonly client: AiClient
  readonly tasks: AiTasks
  readonly bulk: BulkRunner
  private readonly active = new Map<string, AbortController>()

  get vaults(): Record<AiProvider, KeyVault> {
    return this.deps.vaults
  }

  constructor(private readonly deps: AiServiceDeps) {
    const { library, vaults } = deps
    this.client = new AiClient({
      getApiKey: (provider) => vaults[provider].get(),
      settings: () => loadAiSettings(library),
      usage: new LibraryUsageSink(library),
      baseURL: deps.baseURL,
      baseURLs: deps.baseURLs,
      fetch: deps.fetch,
      maxRetries: deps.maxRetries
    })
    this.tasks = new AiTasks(this.client)
    this.bulk = new BulkRunner({
      generator: this.tasks,
      library,
      protectedFor: (projectId) => library.protectedFor(projectId),
      onUpdate: (s) => deps.events.bulk(s)
    })
  }

  status(): AiStatus {
    const since = monthStartIso()
    const keys = Object.fromEntries(
      AI_PROVIDERS.map((p) => [p, this.deps.vaults[p].status()])
    ) as Record<AiProvider, KeyStatus>
    const settings = loadAiSettings(this.deps.library)
    const needed = [...new Set([providerOf(settings.qualityModel), providerOf(settings.fastModel)])]
    const missing = needed.filter((p) => !keys[p].hasKey).map((p) => PROVIDERS[p].name)
    return {
      keys,
      providers: PROVIDERS,
      ready: missing.length === 0,
      missing,
      settings,
      models: MODELS,
      usage: this.deps.library.aiUsageSummary(since),
      month: since.slice(0, 7)
    }
  }

  saveSettings(patch: unknown): AiSettings {
    return saveAiSettings(this.deps.library, patch)
  }

  /**
   * Run one AI job that the page can follow and cancel. `fn` gets the options to pass to the
   * task: the project (for the usage report), the protected words, streaming and cancellation.
   */
  async run<T>(
    requestId: string,
    projectId: number,
    fn: (opts: TaskOptions & { onProgress?: (done: number, total: number) => void }) => Promise<T>
  ): Promise<T> {
    const ctrl = new AbortController()
    this.active.set(requestId, ctrl)
    let last = 0
    const opts: RunOptions & TaskOptions & { onProgress?: (done: number, total: number) => void } =
      {
        projectId,
        signal: ctrl.signal,
        protectedPhrases: this.deps.library.protectedFor(projectId),
        onText: (_delta, soFar) => {
          const now = Date.now()
          if (now - last > 40) {
            last = now
            this.deps.events.stream({ requestId, soFar })
          }
        },
        onProgress: (done, total) => this.deps.events.progress({ requestId, done, total })
      }
    try {
      return await fn(opts)
    } finally {
      this.active.delete(requestId)
    }
  }

  cancel(requestId: string): void {
    this.active.get(requestId)?.abort()
  }
}
