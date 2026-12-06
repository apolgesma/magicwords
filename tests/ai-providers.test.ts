import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AiClient } from '../src/main/ai/client'
import { AiError } from '../src/main/ai/errors'
import { DEFAULT_AI_SETTINGS, saveAiSettings, type AiSettings } from '../src/main/ai/settings'
import { LibraryUsageSink } from '../src/main/ai/usage'
import { Library } from '../src/main/db/library'
import {
  AI_PROVIDERS,
  MODELS,
  PROVIDERS,
  costOf,
  modelInfo,
  providerOf
} from '../src/core/ai/models'
import { pingPrompt, synonymsPrompt } from '../src/core/ai/prompts'
import type { FetchLike } from '../src/main/ai/providers'

interface Sent {
  url: string
  headers: Record<string, string>
  body: Record<string, unknown>
}

/** A fetch stand-in that answers with a scripted SSE stream (or an error status). */
function fakeFetch(reply: (sent: Sent) => { status?: number; events?: unknown[]; body?: string }): {
  fetch: FetchLike
  sent: Sent[]
} {
  const sent: Sent[] = []
  const fetch: FetchLike = async (url, init) => {
    const s: Sent = {
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)) as Record<string, unknown>
    }
    sent.push(s)
    const r = reply(s)
    if (r.status && r.status >= 400) return new Response(r.body ?? '', { status: r.status })
    // split each event over two network chunks, to prove the reader joins them
    const text = (r.events ?? []).map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')
    const half = Math.floor(text.length / 2)
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        const enc = new TextEncoder()
        c.enqueue(enc.encode(text.slice(0, half)))
        c.enqueue(enc.encode(text.slice(half)))
        c.close()
      }
    })
    return new Response(stream, { status: 200 })
  }
  return { fetch, sent }
}

let lib: Library
let settings: AiSettings
let keys: Record<string, string | null>

beforeEach(() => {
  lib = new Library(':memory:')
  settings = { ...DEFAULT_AI_SETTINGS, monthlyLimitUsd: 0 }
  keys = { anthropic: null, openai: 'sk-proj-openai-1234', google: 'AIzaGoogleKey5678' }
})
afterEach(() => lib.close())

const client = (fetch: FetchLike): AiClient =>
  new AiClient({
    getApiKey: (p) => keys[p] ?? null,
    settings: () => settings,
    usage: new LibraryUsageSink(lib),
    fetch,
    maxRetries: 0
  })

const openAiDone = (usage: object, extra: object = {}): object => ({
  type: 'response.completed',
  response: { status: 'completed', usage, ...extra }
})

describe('model catalogue', () => {
  it('lists models from all three companies, each with a price', () => {
    for (const p of AI_PROVIDERS) {
      expect(MODELS.filter((m) => m.provider === p).length).toBeGreaterThan(2)
      expect(modelInfo(PROVIDERS[p].testModel)?.provider).toBe(p)
    }
    for (const m of MODELS) {
      expect(m.inputPerM).toBeGreaterThan(0)
      expect(m.outputPerM).toBeGreaterThan(0)
    }
    expect(new Set(MODELS.map((m) => m.id)).size).toBe(MODELS.length)
    expect(providerOf('gpt-6.2-sol')).toBe('openai')
    expect(providerOf('gemini-4-carbon')).toBe('google')
    expect(providerOf('claude-opus-5-5')).toBe('anthropic')
  })

  it('charges OpenAI long prompts at the higher rate for the whole request', () => {
    const short = costOf(
      { input: 100_000, output: 1000, cacheRead: 0, cacheWrite: 0 },
      'gpt-6.2-sol'
    )
    expect(short).toBeCloseTo((100_000 * 2 + 1000 * 10) / 1e6, 8)
    const long = costOf(
      { input: 300_000, output: 1000, cacheRead: 0, cacheWrite: 0 },
      'gpt-6.2-sol'
    )
    expect(long).toBeCloseTo((300_000 * 4 + 1000 * 15) / 1e6, 8)
  })

  it('saves a GPT or Gemini model as the chosen model', () => {
    const store = new Map<string, string>()
    const s = {
      getSetting: (k: string) => store.get(k),
      setSetting: (k: string, v: string) => void store.set(k, v)
    }
    const next = saveAiSettings(s, {
      qualityModel: 'gpt-6.2-sol',
      fastModel: 'gemini-3.1-flash-lite'
    })
    expect(next.qualityModel).toBe('gpt-6.2-sol')
    expect(next.fastModel).toBe('gemini-3.1-flash-lite')
    expect(saveAiSettings(s, { qualityModel: 'gpt-made-up' }).qualityModel).toBe('gpt-6.2-sol')
  })
})

describe('OpenAI', () => {
  beforeEach(() => {
    settings = { ...settings, qualityModel: 'gpt-6.2-sol', fastModel: 'gpt-6-luna' }
  })

  it('streams the answer, sends the right request and records the cost', async () => {
    const f = fakeFetch(() => ({
      events: [
        { type: 'response.created' },
        { type: 'response.output_text.delta', delta: '{"synonyms": ' },
        { type: 'response.output_text.delta', delta: '["large", "huge"]}' },
        openAiDone({
          input_tokens: 1200,
          output_tokens: 300,
          input_tokens_details: { cached_tokens: 200 }
        })
      ]
    }))
    const seen: string[] = []
    const r = await client(f.fetch).run(synonymsPrompt({ sentence: 'A big dog.', word: 'big' }), {
      onText: (_d, soFar) => seen.push(soFar)
    })
    expect(JSON.parse(r.text)).toEqual({ synonyms: ['large', 'huge'] })
    expect(seen.length).toBe(2)
    expect(r.model).toBe('gpt-6-luna') // a fast-tier task
    expect(r.usage).toEqual({ input: 1000, output: 300, cacheRead: 200, cacheWrite: 0 })
    expect(r.costUsd).toBeCloseTo(costOf(r.usage, 'gpt-6-luna'), 10)

    const s = f.sent[0]!
    expect(s.url).toBe('https://api.openai.com/v1/responses')
    expect(s.headers.authorization).toBe('Bearer sk-proj-openai-1234')
    expect(s.body).toMatchObject({
      model: 'gpt-6-luna',
      stream: true,
      store: false,
      reasoning: { effort: 'low' }
    })
    expect(s.body.max_output_tokens).toBeGreaterThan(0)
    expect(s.body).not.toHaveProperty('temperature')
    expect(String(s.body.instructions)).toContain('TASK: synonyms')
  })

  it('sends no reasoning effort to the pro models', async () => {
    const f = fakeFetch(() => ({
      events: [
        { type: 'response.output_text.delta', delta: 'ok' },
        openAiDone({ input_tokens: 5, output_tokens: 1 })
      ]
    }))
    await client(f.fetch).run(pingPrompt(), { model: 'gpt-5.5-pro' })
    expect(f.sent[0]!.body).not.toHaveProperty('reasoning')
  })

  it('reports a cut-off and a refusal, keeping what arrived', async () => {
    const cut = fakeFetch(() => ({
      events: [
        { type: 'response.output_text.delta', delta: 'Half an ans' },
        {
          type: 'response.incomplete',
          response: {
            status: 'incomplete',
            incomplete_details: { reason: 'max_output_tokens' },
            usage: { input_tokens: 10, output_tokens: 99 }
          }
        }
      ]
    }))
    const e1 = (await client(cut.fetch)
      .run(pingPrompt())
      .catch((e) => e)) as AiError
    expect(e1.code).toBe('cut-off')
    expect(e1.partialText).toBe('Half an ans')

    const no = fakeFetch(() => ({
      events: [
        { type: 'response.refusal.delta', delta: 'I cannot help with that.' },
        openAiDone({ input_tokens: 10, output_tokens: 5 })
      ]
    }))
    const e2 = (await client(no.fetch)
      .run(pingPrompt())
      .catch((e) => e)) as AiError
    expect(e2.code).toBe('refused')
    expect(e2.message).toBe('I cannot help with that.')
    expect(lib.aiUsageSummary('2000-01-01').calls).toBe(2) // billed tokens are recorded anyway
  })

  it('turns error replies into messages a person can act on', async () => {
    const cases: Array<[number, string, string]> = [
      [401, '{"error":{"message":"Incorrect API key provided","code":"invalid_api_key"}}', 'auth'],
      [
        429,
        '{"error":{"message":"You exceeded your current quota","code":"insufficient_quota"}}',
        'billing'
      ],
      [429, '{"error":{"message":"Rate limit reached for requests per minute"}}', 'rate-limit'],
      [404, '{"error":{"message":"The model does not exist"}}', 'bad-request'],
      [503, 'busy', 'overloaded']
    ]
    for (const [status, body, code] of cases) {
      const f = fakeFetch(() => ({ status, body }))
      const e = (await client(f.fetch)
        .run(pingPrompt())
        .catch((x) => x)) as AiError
      expect(e.code, `${status} ${body}`).toBe(code)
      expect(e.message).toContain('OpenAI')
    }
  })

  it('asks for the OpenAI key when it is missing', async () => {
    keys.openai = null
    const f = fakeFetch(() => ({ events: [] }))
    const e = (await client(f.fetch)
      .run(pingPrompt())
      .catch((x) => x)) as AiError
    expect(e.code).toBe('no-key')
    expect(e.message).toContain('OpenAI')
    expect(f.sent.length).toBe(0)
  })
})

describe('Gemini', () => {
  beforeEach(() => {
    settings = {
      ...settings,
      qualityModel: 'gemini-4-hydrogen',
      fastModel: 'gemini-3.1-flash-lite'
    }
  })

  it('streams the answer without thoughts, sends the right request and counts thinking as output', async () => {
    const f = fakeFetch(() => ({
      events: [
        { candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }] } }] },
        { candidates: [{ content: { parts: [{ text: 'Hello ' }] } }] },
        {
          candidates: [{ content: { parts: [{ text: 'world' }] }, finishReason: 'STOP' }],
          usageMetadata: {
            promptTokenCount: 800,
            candidatesTokenCount: 50,
            thoughtsTokenCount: 150,
            cachedContentTokenCount: 300
          }
        }
      ]
    }))
    const r = await client(f.fetch).run({ ...pingPrompt(), tier: 'quality' })
    expect(r.text).toBe('Hello world')
    expect(r.model).toBe('gemini-4-hydrogen')
    expect(r.usage).toEqual({ input: 500, output: 200, cacheRead: 300, cacheWrite: 0 })
    expect(r.costUsd).toBeCloseTo((500 * 1.5 + 200 * 7.5 + 300 * 0.075) / 1e6, 10)

    const s = f.sent[0]!
    expect(s.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:streamGenerateContent?alt=sse'
    )
    expect(s.headers['x-goog-api-key']).toBe('AIzaGoogleKey5678')
    expect(s.body).toMatchObject({
      contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
      generationConfig: { maxOutputTokens: 200 }
    })
    expect(JSON.stringify(s.body.systemInstruction)).toContain('TASK: ping')
  })

  it('reports blocked prompts and safety stops as refusals, and MAX_TOKENS as a cut-off', async () => {
    const blocked = fakeFetch(() => ({
      events: [{ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }]
    }))
    expect(
      (
        (await client(blocked.fetch)
          .run(pingPrompt())
          .catch((e) => e)) as AiError
      ).code
    ).toBe('refused')
    const safety = fakeFetch(() => ({ events: [{ candidates: [{ finishReason: 'SAFETY' }] }] }))
    expect(
      (
        (await client(safety.fetch)
          .run(pingPrompt())
          .catch((e) => e)) as AiError
      ).code
    ).toBe('refused')
    const cut = fakeFetch(() => ({
      events: [
        { candidates: [{ content: { parts: [{ text: 'Part' }] }, finishReason: 'MAX_TOKENS' }] }
      ]
    }))
    const e = (await client(cut.fetch)
      .run(pingPrompt())
      .catch((x) => x)) as AiError
    expect(e.code).toBe('cut-off')
    expect(e.partialText).toBe('Part')
  })

  it('recognises a rejected key', async () => {
    const f = fakeFetch(() => ({
      status: 400,
      body: '{"error":{"code":400,"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}'
    }))
    const e = (await client(f.fetch)
      .run(pingPrompt())
      .catch((x) => x)) as AiError
    expect(e.code).toBe('auth')
    expect(e.message).toContain('Google')
  })
})
