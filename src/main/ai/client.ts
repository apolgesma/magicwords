import Anthropic from '@anthropic-ai/sdk'
import { estimateCost, estimateTokens } from '../../core/ai/estimate'
import {
  PROVIDERS,
  costOf,
  formatUsd,
  modelInfo,
  providerOf,
  type AiProvider,
  type ModelId,
  type ModelInfo,
  type Usage
} from '../../core/ai/models'
import type { PromptSpec, SystemBlock } from '../../core/ai/prompts'
import { AiError } from './errors'
import { callGemini, callOpenAi, type FetchLike, type RawReply } from './providers'
import type { AiSettings } from './settings'

/** Beta that lets the API re-run a refused request on another model by itself. */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01'

export interface UsageEvent {
  projectId: number
  task: string
  model: string
  usage: Usage
  costUsd: number
}

/** Where spending is recorded, and what has been spent so far this month. */
export interface UsageSink {
  record(e: UsageEvent): void
  spentThisMonth(): number
}

export interface RunOptions {
  projectId?: number
  /** called for each piece of text as it arrives */
  onText?: (delta: string, soFar: string) => void
  signal?: AbortSignal
  /** use this model instead of the one chosen in settings (the key test does this) */
  model?: ModelId
}

export interface RunResult {
  text: string
  usage: Usage
  costUsd: number
  model: ModelId
  stopReason: string
}

/** What the task layer needs from the client. Tests give it a scripted stand-in. */
export interface AiRunner {
  run(spec: PromptSpec, opts?: RunOptions): Promise<RunResult>
}

export interface AiClientDeps {
  getApiKey(provider: AiProvider): string | null
  settings(): AiSettings
  usage: UsageSink
  /** point the Anthropic SDK somewhere else: used only by the headless self-test and the tests */
  baseURL?: string
  /** the same for OpenAI and Gemini */
  baseURLs?: Partial<Record<'openai' | 'google', string>>
  /** stand-in for fetch (OpenAI and Gemini), for the tests */
  fetch?: FetchLike
  maxRetries?: number
}

interface FinalMessage {
  content: Array<{ type: string; text?: string }>
  usage?: {
    input_tokens?: number
    output_tokens?: number
    cache_read_input_tokens?: number | null
    cache_creation_input_tokens?: number | null
  }
  stop_reason?: string | null
  stop_details?: { explanation?: string | null; category?: string | null } | null
}

interface TextStream {
  on(event: 'text', cb: (delta: string) => void): unknown
  finalMessage(): Promise<FinalMessage>
}

function systemBlocks(
  system: string | SystemBlock[]
): Array<{ type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }> {
  const blocks = typeof system === 'string' ? [{ text: system }] : system
  return blocks.map((b) => ({
    type: 'text' as const,
    text: b.text,
    ...('cache' in b && b.cache ? { cache_control: { type: 'ephemeral' as const } } : {})
  }))
}

export function monthStartIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
}

export class AiClient implements AiRunner {
  private sdk: { key: string; client: Anthropic } | null = null

  constructor(private readonly deps: AiClientDeps) {}

  private client(key: string): Anthropic {
    if (this.sdk?.key !== key) {
      this.sdk = {
        key,
        client: new Anthropic({
          apiKey: key,
          baseURL: this.deps.baseURL,
          maxRetries: this.deps.maxRetries ?? 3,
          timeout: 10 * 60 * 1000
        })
      }
    }
    return this.sdk.client
  }

  /** Which model a request will use, so the page can show it and estimate the cost. */
  modelFor(spec: Pick<PromptSpec, 'tier'>): ModelId {
    const s = this.deps.settings()
    return spec.tier === 'fast' ? s.fastModel : s.qualityModel
  }

  private checkLimit(spec: PromptSpec, model: ModelId): void {
    const limit = this.deps.settings().monthlyLimitUsd
    if (!(limit > 0)) return
    const spent = this.deps.usage.spentThisMonth()
    if (spent >= limit) {
      throw new AiError(
        'spend-limit',
        `You have reached your monthly AI limit of ${formatUsd(limit)} (spent ${formatUsd(spent)}). Raise the limit in AI settings to continue.`
      )
    }
    const text =
      (typeof spec.system === 'string' ? spec.system : spec.system.map((b) => b.text).join('\n')) +
      spec.user
    const low = estimateCost([
      { model, inputTokens: estimateTokens(text), outputTokens: Math.min(spec.maxTokens, 1500) }
    ]).low
    if (spent + low > limit) {
      throw new AiError(
        'spend-limit',
        `This request (about ${formatUsd(low)}) would take you over your monthly AI limit of ${formatUsd(limit)}. Raise the limit in AI settings to continue.`
      )
    }
  }

  async run(spec: PromptSpec, opts: RunOptions = {}): Promise<RunResult> {
    const model = opts.model ?? this.modelFor(spec)
    const provider = providerOf(model)
    const p = PROVIDERS[provider]
    const key = this.deps.getApiKey(provider)
    if (!key) {
      throw new AiError(
        'no-key',
        `Add your ${p.name} API key in AI settings first (the chosen model, ${modelInfo(model)?.label ?? model}, needs it).`
      )
    }
    this.checkLimit(spec, model)
    if (opts.signal?.aborted) throw new AiError('cancelled', 'Cancelled.')

    let soFar = ''
    const onText = (d: string): void => {
      soFar += d
      opts.onText?.(d, soFar)
    }
    const info: ModelInfo = modelInfo(model) ?? {
      id: model,
      provider,
      label: model,
      blurb: '',
      inputPerM: 0,
      outputPerM: 0,
      cacheReadPerM: 0,
      cacheWritePerM: 0,
      supportsFallbacks: false
    }
    const call = {
      key,
      model: info,
      spec,
      onText,
      signal: opts.signal,
      fetch: this.deps.fetch,
      maxRetries: this.deps.maxRetries ?? 3
    }
    const reply =
      provider === 'openai'
        ? await callOpenAi({ ...call, baseURL: this.deps.baseURLs?.openai })
        : provider === 'google'
          ? await callGemini({ ...call, baseURL: this.deps.baseURLs?.google })
          : await this.callAnthropic(key, spec, model, onText, opts.signal)

    const { text, usage } = reply
    const costUsd = costOf(usage, model)
    // the tokens were used (and billed) even if the answer is unusable, so always record them
    this.deps.usage.record({
      projectId: opts.projectId ?? 0,
      task: spec.task,
      model,
      usage,
      costUsd
    })

    if (reply.stop === 'refusal') {
      const err = new AiError(
        'refused',
        reply.refusal?.trim() ||
          `${p.family} declined to do this. Try rewording the text or the request.`
      )
      err.partialText = text
      throw err
    }
    if (reply.stop === 'max_tokens') {
      const err = new AiError(
        'cut-off',
        'The answer was cut off because it hit its length limit. Try a shorter piece of text.'
      )
      err.partialText = text
      throw err
    }
    return { text, usage, costUsd, model, stopReason: reply.stopReason ?? 'end_turn' }
  }

  private async callAnthropic(
    key: string,
    spec: PromptSpec,
    model: ModelId,
    onText: (d: string) => void,
    signal?: AbortSignal
  ): Promise<RawReply> {
    const settings = this.deps.settings()
    // No temperature, thinking or forced-tool settings: current models reject them. Effort and
    // max_tokens do the steering; the model decides how much to think.
    const params = {
      model,
      max_tokens: spec.maxTokens,
      system: systemBlocks(spec.system),
      messages: [{ role: 'user' as const, content: spec.user }],
      output_config: { effort: spec.effort }
    }

    const client = this.client(key)
    let final: FinalMessage
    try {
      const useFallbacks = settings.useFallbacks && !!modelInfo(model)?.supportsFallbacks
      const stream = (useFallbacks
        ? client.beta.messages.stream(
            { ...params, betas: [FALLBACK_BETA], fallbacks: 'default' },
            { signal }
          )
        : client.messages.stream(params, { signal })) as unknown as TextStream
      stream.on('text', onText)
      final = await stream.finalMessage()
    } catch (e) {
      throw mapError(e)
    }

    const u = final.usage ?? {}
    const usage: Usage = {
      input: u.input_tokens ?? 0,
      output: u.output_tokens ?? 0,
      cacheRead: u.cache_read_input_tokens ?? 0,
      cacheWrite: u.cache_creation_input_tokens ?? 0
    }
    const text = final.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('')
    const stopReason = final.stop_reason ?? 'end_turn'
    return {
      text,
      usage,
      stopReason,
      stop:
        stopReason === 'refusal' ? 'refusal' : stopReason === 'max_tokens' ? 'max_tokens' : 'end',
      refusal: final.stop_details?.explanation?.trim() || undefined
    }
  }
}

/** SDK errors to messages a person can act on. */
export function mapError(e: unknown): AiError {
  if (e instanceof AiError) return e
  if (e instanceof Anthropic.APIUserAbortError) return new AiError('cancelled', 'Cancelled.')
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
    return new AiError('auth', 'Anthropic rejected your API key. Check it in AI settings.')
  }
  if (e instanceof Anthropic.RateLimitError) {
    return new AiError(
      'rate-limit',
      'Anthropic is limiting how fast you can send requests. Wait a minute and try again.',
      true
    )
  }
  if (e instanceof Anthropic.APIConnectionError) {
    return new AiError(
      'network',
      'Could not reach Anthropic. Check your internet connection and try again.',
      true
    )
  }
  if (e instanceof Anthropic.BadRequestError) {
    if (/credit balance|billing|payment/i.test(e.message)) {
      return new AiError(
        'billing',
        'Your Anthropic account has no credit left. Add credit at console.anthropic.com, then try again.'
      )
    }
    return new AiError('bad-request', `Anthropic could not process the request: ${e.message}`)
  }
  if (e instanceof Anthropic.APIError) {
    if (e.status === 402)
      return new AiError(
        'billing',
        'Your Anthropic account has no credit left. Add credit at console.anthropic.com, then try again.'
      )
    if (e.status === 529 || (e.status ?? 0) >= 500) {
      return new AiError(
        'overloaded',
        'Anthropic is busy or having problems right now. Try again in a few minutes.',
        true
      )
    }
    return new AiError(
      'unknown',
      `Anthropic returned an error (${e.status ?? 'no status'}): ${e.message}`
    )
  }
  return new AiError('unknown', e instanceof Error ? e.message : String(e))
}
