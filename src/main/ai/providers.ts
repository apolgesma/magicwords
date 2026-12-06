import type { AiProvider, ModelInfo, Usage } from '../../core/ai/models'
import { PROVIDERS } from '../../core/ai/models'
import type { PromptSpec, SystemBlock } from '../../core/ai/prompts'
import { AiError } from './errors'

/**
 * OpenAI (Responses API) and Google Gemini (generateContent API), spoken directly over HTTPS
 * with streaming. No SDK: each needs only one request type, and the replies are checked here.
 */

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

/** What one streamed request produced, in the same shape for every company. */
export interface RawReply {
  text: string
  usage: Usage
  stop: 'end' | 'refusal' | 'max_tokens'
  /** why the answer was refused, if the service said */
  refusal?: string
  /** the service's own name for why it stopped (Anthropic only) */
  stopReason?: string
}

export interface CallOptions {
  key: string
  model: ModelInfo
  spec: PromptSpec
  onText: (delta: string) => void
  signal?: AbortSignal
  fetch?: FetchLike
  baseURL?: string
  maxRetries: number
}

export const DEFAULT_BASE: Record<Exclude<AiProvider, 'anthropic'>, string> = {
  openai: 'https://api.openai.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta'
}

export function systemText(system: string | SystemBlock[]): string {
  return typeof system === 'string' ? system : system.map((b) => b.text).join('\n')
}

// ------------------------------------------------------------------------ shared plumbing

const wait = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        reject(new AiError('cancelled', 'Cancelled.'))
      },
      { once: true }
    )
  })

function isAbort(e: unknown, signal?: AbortSignal): boolean {
  return !!signal?.aborted || (e instanceof Error && e.name === 'AbortError')
}

/** Send the request, retrying (with a growing pause) on busy and network errors. */
async function send(
  provider: AiProvider,
  url: string,
  init: RequestInit,
  opts: CallOptions
): Promise<Response> {
  const doFetch = opts.fetch ?? ((u: string, i: RequestInit) => fetch(u, i))
  for (let attempt = 0; ; attempt++) {
    if (opts.signal?.aborted) throw new AiError('cancelled', 'Cancelled.')
    let res: Response
    try {
      res = await doFetch(url, { ...init, signal: opts.signal })
    } catch (e) {
      if (isAbort(e, opts.signal)) throw new AiError('cancelled', 'Cancelled.')
      if (attempt < opts.maxRetries) {
        await wait(500 * 2 ** attempt, opts.signal)
        continue
      }
      throw new AiError(
        'network',
        `Could not reach ${PROVIDERS[provider].name}. Check your internet connection and try again.`,
        true
      )
    }
    if (res.ok) return res
    const body = await res.text().catch(() => '')
    const retryable = res.status === 429 || res.status >= 500
    if (retryable && attempt < opts.maxRetries && !/quota|billing|credit/i.test(body)) {
      const after = Number(res.headers.get('retry-after'))
      await wait(after > 0 && after < 60 ? after * 1000 : 1000 * 2 ** attempt, opts.signal)
      continue
    }
    throw httpError(provider, res.status, body)
  }
}

/** The message inside an error reply from either service. */
function errorText(body: string): { message: string; code: string } {
  try {
    const o = JSON.parse(body) as {
      error?: { message?: string; code?: unknown; status?: unknown; type?: unknown }
    }
    const e = o.error ?? {}
    return {
      message: String(e.message ?? body).slice(0, 500),
      code: String(e.status ?? e.code ?? e.type ?? '')
    }
  } catch {
    return { message: body.slice(0, 500), code: '' }
  }
}

export function httpError(provider: AiProvider, status: number, body: string): AiError {
  const p = PROVIDERS[provider]
  const { message, code } = errorText(body)
  const billing = `Your ${p.name} account has no credit or has used its quota. Check billing at ${p.keySite}, then try again.`
  if (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|invalid_api_key|API key not valid/i.test(message + code)
  ) {
    return new AiError('auth', `${p.name} rejected your API key. Check it in AI settings.`)
  }
  if (status === 402 || /insufficient_quota|billing|credit/i.test(message + code)) {
    return new AiError('billing', billing)
  }
  if (status === 429) {
    if (/quota/i.test(message) && !/per minute|rate/i.test(message))
      return new AiError('billing', billing)
    return new AiError(
      'rate-limit',
      `${p.name} is limiting how fast you can send requests. Wait a minute and try again.`,
      true
    )
  }
  if (status === 404) {
    return new AiError(
      'bad-request',
      `${p.name} does not offer this model to your account (${message}). Pick another model in AI settings.`
    )
  }
  if (status >= 500) {
    return new AiError(
      'overloaded',
      `${p.name} is busy or having problems right now. Try again in a few minutes.`,
      true
    )
  }
  if (status === 400)
    return new AiError('bad-request', `${p.name} could not process the request: ${message}`)
  return new AiError('unknown', `${p.name} returned an error (${status}): ${message}`)
}

/** Read a server-sent-event stream and hand each event's data (parsed JSON) to `onData`. */
async function readSse(
  provider: AiProvider,
  res: Response,
  signal: AbortSignal | undefined,
  onData: (data: unknown) => void
): Promise<void> {
  if (!res.body) throw new AiError('bad-reply', `${PROVIDERS[provider].name} sent an empty reply.`)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  const flush = (block: string): void => {
    const data = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart())
      .join('\n')
    if (!data || data === '[DONE]') return
    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      return // not JSON: a keep-alive or comment
    }
    onData(parsed)
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let m: RegExpExecArray | null
      while ((m = /\r?\n\r?\n/.exec(buf))) {
        const block = buf.slice(0, m.index)
        buf = buf.slice(m.index + m[0].length)
        flush(block)
      }
    }
    buf += decoder.decode()
    if (buf.trim()) flush(buf)
  } catch (e) {
    if (e instanceof AiError) throw e
    if (isAbort(e, signal)) throw new AiError('cancelled', 'Cancelled.')
    throw new AiError(
      'network',
      `The connection to ${PROVIDERS[provider].name} broke off. Try again.`,
      true
    )
  }
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

// --------------------------------------------------------------------------------- OpenAI

interface OpenAiResponse {
  status?: string
  incomplete_details?: { reason?: string } | null
  error?: { message?: string } | null
  usage?: {
    input_tokens?: number
    output_tokens?: number
    input_tokens_details?: { cached_tokens?: number }
  }
}

export async function callOpenAi(opts: CallOptions): Promise<RawReply> {
  const { spec, model } = opts
  const body: Record<string, unknown> = {
    model: model.id,
    instructions: systemText(spec.system),
    input: spec.user,
    max_output_tokens: spec.maxTokens,
    stream: true,
    store: false
  }
  if (!model.fixedEffort) body.reasoning = { effort: spec.effort }
  const res = await send(
    'openai',
    `${opts.baseURL ?? DEFAULT_BASE.openai}/responses`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.key}` },
      body: JSON.stringify(body)
    },
    opts
  )

  let text = ''
  let refusal = ''
  let final: OpenAiResponse | null = null
  let failure: string | null = null
  await readSse('openai', res, opts.signal, (d) => {
    const e = d as { type?: string; delta?: string; response?: OpenAiResponse; message?: string }
    switch (e.type) {
      case 'response.output_text.delta':
        if (typeof e.delta === 'string') {
          text += e.delta
          opts.onText(e.delta)
        }
        break
      case 'response.refusal.delta':
        if (typeof e.delta === 'string') refusal += e.delta
        break
      case 'response.completed':
      case 'response.incomplete':
        final = e.response ?? {}
        break
      case 'response.failed':
        failure = e.response?.error?.message ?? 'The request failed.'
        break
      case 'error':
        failure = e.message ?? 'The request failed.'
        break
    }
  })
  if (failure) throw new AiError('unknown', `OpenAI could not finish the answer: ${failure}`, true)
  const f = (final ?? {}) as OpenAiResponse
  if (!final && !text)
    throw new AiError('bad-reply', 'OpenAI ended the answer without sending it.', true)

  const u = f.usage ?? {}
  const cached = num(u.input_tokens_details?.cached_tokens)
  const usage: Usage = {
    input: Math.max(0, num(u.input_tokens) - cached),
    output: num(u.output_tokens), // includes reasoning tokens, which are billed as output
    cacheRead: cached,
    cacheWrite: 0
  }
  const reason = f.incomplete_details?.reason
  if (refusal || reason === 'content_filter') {
    return { text, usage, stop: 'refusal', refusal: refusal.trim() || undefined }
  }
  if (f.status === 'incomplete' && reason === 'max_output_tokens') {
    return { text, usage, stop: 'max_tokens' }
  }
  return { text, usage, stop: 'end' }
}

// --------------------------------------------------------------------------------- Gemini

interface GeminiChunk {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> }
    finishReason?: string
  }>
  promptFeedback?: { blockReason?: string; blockReasonMessage?: string }
  usageMetadata?: {
    promptTokenCount?: number
    candidatesTokenCount?: number
    thoughtsTokenCount?: number
    cachedContentTokenCount?: number
  }
  error?: { message?: string }
}

const GEMINI_REFUSALS = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY'
])

export async function callGemini(opts: CallOptions): Promise<RawReply> {
  const { spec, model } = opts
  const body = {
    systemInstruction: { parts: [{ text: systemText(spec.system) }] },
    contents: [{ role: 'user', parts: [{ text: spec.user }] }],
    // the output limit also covers the model's thinking, which Gemini bills as output
    generationConfig: { maxOutputTokens: spec.maxTokens }
  }
  const res = await send(
    'google',
    `${opts.baseURL ?? DEFAULT_BASE.google}/models/${encodeURIComponent(model.id)}:streamGenerateContent?alt=sse`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.key },
      body: JSON.stringify(body)
    },
    opts
  )

  let text = ''
  let finish = ''
  let blocked = ''
  let meta: GeminiChunk['usageMetadata'] = {}
  let failure: string | null = null
  await readSse('google', res, opts.signal, (d) => {
    const c = d as GeminiChunk
    if (c.error) failure = c.error.message ?? 'The request failed.'
    if (c.usageMetadata) meta = c.usageMetadata // each chunk carries the running totals
    if (c.promptFeedback?.blockReason) {
      blocked = c.promptFeedback.blockReasonMessage || c.promptFeedback.blockReason
    }
    const cand = c.candidates?.[0]
    if (cand?.finishReason) finish = cand.finishReason
    for (const part of cand?.content?.parts ?? []) {
      if (part.thought || typeof part.text !== 'string' || !part.text) continue
      text += part.text
      opts.onText(part.text)
    }
  })
  if (failure) throw new AiError('unknown', `Gemini could not finish the answer: ${failure}`, true)

  const cached = num(meta?.cachedContentTokenCount)
  const usage: Usage = {
    input: Math.max(0, num(meta?.promptTokenCount) - cached),
    output: num(meta?.candidatesTokenCount) + num(meta?.thoughtsTokenCount),
    cacheRead: cached,
    cacheWrite: 0
  }
  if (blocked)
    return { text, usage, stop: 'refusal', refusal: `Gemini blocked the request (${blocked}).` }
  if (GEMINI_REFUSALS.has(finish)) {
    return {
      text,
      usage,
      stop: 'refusal',
      refusal: `Gemini stopped the answer (${finish.toLowerCase()}).`
    }
  }
  if (finish === 'MAX_TOKENS') return { text, usage, stop: 'max_tokens' }
  if (!finish && !text)
    throw new AiError('bad-reply', 'Gemini ended the answer without sending it.', true)
  return { text, usage, stop: 'end' }
}
