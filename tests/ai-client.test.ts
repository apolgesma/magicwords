import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  startFakeAnthropic,
  type FakeAnthropic,
  type FakeReply
} from '../scripts/fakeAnthropic.mjs'
import { costOf } from '../src/core/ai/models'
import { draftPrompt, editPrompt, pingPrompt, synonymsPrompt } from '../src/core/ai/prompts'
import { AiClient, monthStartIso } from '../src/main/ai/client'
import { AiError } from '../src/main/ai/errors'
import {
  DEFAULT_AI_SETTINGS,
  loadAiSettings,
  saveAiSettings,
  type AiSettings
} from '../src/main/ai/settings'
import { LibraryUsageSink } from '../src/main/ai/usage'
import { KeyVault, validateKey, type CryptoLike } from '../src/main/ai/vault'
import { Library } from '../src/main/db/library'

let fake: FakeAnthropic
let override: ((ctx: { task: string }) => FakeReply | string | undefined) | undefined
let lib: Library
let settings: AiSettings
let key: string | null

beforeAll(async () => {
  fake = await startFakeAnthropic({ respond: (ctx) => override?.(ctx) })
})
afterAll(async () => {
  fake.closeAllConnections()
  await fake.close()
})
beforeEach(() => {
  fake.requests.length = 0
  fake.setDelay(0)
  override = undefined
  lib = new Library(':memory:')
  settings = { ...DEFAULT_AI_SETTINGS, monthlyLimitUsd: 0 }
  key = 'sk-ant-test-key-1234'
})
afterEach(() => lib.close())

const client = (maxRetries = 2): AiClient =>
  new AiClient({
    getApiKey: () => key,
    settings: () => settings,
    usage: new LibraryUsageSink(lib),
    baseURL: fake.url,
    maxRetries
  })

const brief = { keyword: 'herbal tea', secondary: [], audience: '', tone: '', words: 800 }

describe('AiClient: a normal request', () => {
  it('streams text as it arrives and returns the full answer', async () => {
    const pieces: string[] = []
    const r = await client().run(synonymsPrompt({ sentence: 'The big dog barked.', word: 'big' }), {
      onText: (d, soFar) => pieces.push(soFar)
    })
    expect(JSON.parse(r.text)).toEqual({ synonyms: ['swift', 'speedy', 'brisk'] })
    expect(pieces.length).toBeGreaterThan(1) // arrived in several pieces
    expect(pieces.at(-1)).toBe(r.text)
    expect(r.stopReason).toBe('end_turn')
  })

  it('sends only parameters the current models accept', async () => {
    await client().run(synonymsPrompt({ sentence: 'A big dog.', word: 'big' }))
    const req = fake.requests[0]
    expect(req?.headers.authorization).toBe('Bearer sk-ant-test-key-1234')
    expect(req?.body.model).toBe('claude-haiku-5-5')
    expect(req?.body.stream).toBe(true)
    expect(req?.body.output_config).toEqual({ effort: 'low' })
    for (const forbidden of ['temperature', 'top_p', 'top_k', 'thinking', 'tool_choice']) {
      expect(forbidden in (req?.body ?? {})).toBe(false)
    }
    expect(req?.body.messages).toEqual([
      { role: 'user', content: expect.stringContaining('«big»') }
    ])
    expect(req?.body.system[0].text.startsWith('TASK: synonyms')).toBe(true)
  })

  it('uses the model chosen for the tier', async () => {
    settings = {
      ...settings,
      qualityModel: 'claude-opus-5-5',
      fastModel: 'claude-haiku-5-5',
      useFallbacks: false
    }
    await client().run(editPrompt({ text: 'The quick fox.', action: 'paraphrase' }))
    await client().run(pingPrompt())
    expect(fake.requests.map((r) => r.body.model)).toEqual(['claude-opus-5-5', 'claude-haiku-5-5'])
  })

  it('records tokens and cost, and attributes them to the project and task', async () => {
    const r = await client().run(
      editPrompt({ text: 'The quick fox jumps.', action: 'paraphrase' }),
      { projectId: 7 }
    )
    expect(r.usage.input).toBeGreaterThan(0)
    expect(r.usage.output).toBeGreaterThan(0)
    expect(r.costUsd).toBeCloseTo(costOf(r.usage, 'claude-sonnet-5-5'), 10)
    const s = lib.aiUsageSummary(monthStartIso())
    expect(s.calls).toBe(1)
    expect(s.costUsd).toBeCloseTo(r.costUsd, 10)
    expect(s.byTask).toEqual([{ task: 'edit', calls: 1, costUsd: expect.any(Number) }])
    expect(s.byProject[0]?.projectId).toBe(7)
  })

  it('counts cache reads and writes at their own prices', async () => {
    override = () => ({
      text: 'ok',
      usage: {
        input_tokens: 100,
        output_tokens: 10,
        cache_read_input_tokens: 5000,
        cache_creation_input_tokens: 2000
      }
    })
    const r = await client().run(pingPrompt())
    expect(r.usage).toEqual({ input: 100, output: 10, cacheRead: 5000, cacheWrite: 2000 })
    expect(r.costUsd).toBeCloseTo(costOf(r.usage, 'claude-haiku-5-5'), 10)
  })

  it('passes a cache breakpoint through on the shared prompt block', async () => {
    settings = { ...settings, useFallbacks: false }
    await client().run(
      draftPrompt({
        brief,
        title: 'T',
        outline: [{ heading: 'H', points: [] }],
        part: { kind: 'intro' },
        written: ''
      })
    )
    expect(fake.requests[0]?.body.system[0].cache_control).toEqual({ type: 'ephemeral' })
  })
})

describe('AiClient: refusal fallbacks', () => {
  it('asks the API to fall back on models that allow it', async () => {
    settings = { ...settings, qualityModel: 'claude-sonnet-5-5', useFallbacks: true }
    await client().run(editPrompt({ text: 'The quick fox.', action: 'paraphrase' }))
    const req = fake.requests[0]
    expect(req?.body.fallbacks).toBe('default')
    expect(String(req?.headers['anthropic-beta'])).toContain('server-side-fallback-2026-07-01')
  })

  it('does not for Haiku 5.5, which has none, nor when switched off', async () => {
    await client().run(pingPrompt())
    expect(fake.requests[0]?.body.fallbacks).toBeUndefined()
    expect(fake.requests[0]?.headers['anthropic-beta']).toBeUndefined()
    settings = { ...settings, useFallbacks: false }
    await client().run(editPrompt({ text: 'The quick fox.', action: 'paraphrase' }))
    expect(fake.requests[1]?.body.fallbacks).toBeUndefined()
  })
})

describe('AiClient: when things go wrong', () => {
  const expectCode = async (p: Promise<unknown>, code: string): Promise<AiError> => {
    const e = await p.then(
      () => null,
      (x: unknown) => x
    )
    expect(e).toBeInstanceOf(AiError)
    expect((e as AiError).code).toBe(code)
    return e as AiError
  }

  it('asks for a key when there is none, without sending anything', async () => {
    key = null
    const e = await expectCode(client().run(pingPrompt()), 'no-key')
    expect(e.message).toMatch(/API key/)
    expect(fake.requests).toHaveLength(0)
  })

  it('explains a rejected key', async () => {
    key = 'bad-key'
    const e = await expectCode(client().run(pingPrompt()), 'auth')
    expect(e.message).toMatch(/rejected your API key/)
  })

  it('retries a busy service and then succeeds', async () => {
    fake.failNext(529, 'Overloaded')
    const r = await client(2).run(pingPrompt())
    expect(r.text).toBe('ok')
    expect(fake.requests).toHaveLength(2)
  })

  it('retries a rate limit and then succeeds', async () => {
    fake.failNext(429, 'slow down', 'rate_limit_error')
    expect((await client(2).run(pingPrompt())).text).toBe('ok')
  })

  it('gives up with a clear message when the service stays down', async () => {
    fake.failNext(529, 'Overloaded')
    fake.failNext(529, 'Overloaded')
    const e = await expectCode(client(1).run(pingPrompt()), 'overloaded')
    expect(e.retryable).toBe(true)
    expect(e.message).toMatch(/busy/)
  })

  it('tells the user when the account has no credit', async () => {
    fake.failNext(
      400,
      'Your credit balance is too low to access the Anthropic API.',
      'invalid_request_error'
    )
    const e = await expectCode(client().run(pingPrompt()), 'billing')
    expect(e.message).toMatch(/no credit/)
    expect(fake.requests).toHaveLength(1) // a 400 is not retried
  })

  it('reports other rejected requests with the service message', async () => {
    fake.failNext(400, 'max_tokens: too large', 'invalid_request_error')
    const e = await expectCode(client().run(pingPrompt()), 'bad-request')
    expect(e.message).toContain('max_tokens: too large')
  })

  it('explains a refusal and still records what it cost', async () => {
    override = () => ({ text: '', stopReason: 'refusal' })
    const e = await expectCode(
      client().run(editPrompt({ text: 'The quick fox.', action: 'paraphrase' })),
      'refused'
    )
    expect(e.message).toContain('declined')
    expect(lib.aiUsageSummary(monthStartIso()).calls).toBe(1)
  })

  it('keeps the partial text when an answer is cut off, and records the cost', async () => {
    override = () => ({ text: 'The first half of the', stopReason: 'max_tokens' })
    const e = await expectCode(
      client().run(editPrompt({ text: 'The quick fox.', action: 'paraphrase' })),
      'cut-off'
    )
    expect(e.partialText).toBe('The first half of the')
    expect(lib.aiUsageSummary(monthStartIso()).calls).toBe(1)
  })

  it('cancels when asked', async () => {
    fake.setDelay(600)
    const ctrl = new AbortController()
    const p = client().run(pingPrompt(), { signal: ctrl.signal })
    setTimeout(() => ctrl.abort(), 80)
    await expectCode(p, 'cancelled')
    const before = new AbortController()
    before.abort()
    await expectCode(client().run(pingPrompt(), { signal: before.signal }), 'cancelled')
  })

  it('reports an unreachable service as a network problem', async () => {
    const dead = new AiClient({
      getApiKey: () => key,
      settings: () => settings,
      usage: new LibraryUsageSink(lib),
      baseURL: 'http://127.0.0.1:1',
      maxRetries: 0
    })
    const e = await expectCode(dead.run(pingPrompt()), 'network')
    expect(e.retryable).toBe(true)
  })
})

describe('AiClient: the monthly spending limit', () => {
  const expectLimit = async (p: Promise<unknown>): Promise<AiError> => {
    const e = await p.then(
      () => null,
      (x: unknown) => x
    )
    expect((e as AiError).code).toBe('spend-limit')
    return e as AiError
  }

  it('blocks everything once the limit is reached, before sending a request', async () => {
    settings = { ...settings, monthlyLimitUsd: 1 }
    lib.recordAiUsage({
      projectId: 0,
      task: 'draft',
      model: 'claude-sonnet-5-5',
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      costUsd: 1.0
    })
    const e = await expectLimit(client().run(pingPrompt()))
    expect(e.message).toMatch(/reached your monthly AI limit of \$1\.00/)
    expect(fake.requests).toHaveLength(0)
  })

  it('blocks a request that would clearly take it over', async () => {
    settings = { ...settings, monthlyLimitUsd: 0.0000001 }
    const e = await expectLimit(client().run(pingPrompt()))
    expect(e.message).toMatch(/would take you over/)
    expect(fake.requests).toHaveLength(0)
  })

  it('lets requests through while there is room, and counts them', async () => {
    settings = { ...settings, monthlyLimitUsd: 1 }
    await client().run(pingPrompt())
    expect(fake.requests).toHaveLength(1)
    expect(lib.aiSpendSince(monthStartIso())).toBeGreaterThan(0)
  })

  it('0 means no limit', async () => {
    lib.recordAiUsage({
      projectId: 0,
      task: 'x',
      model: 'claude-sonnet-5-5',
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      costUsd: 9999
    })
    await client().run(pingPrompt())
    expect(fake.requests).toHaveLength(1)
  })

  it('only counts spending from the current month', () => {
    const sink = new LibraryUsageSink(lib, () => new Date('2026-12-15T12:00:00Z'))
    lib.db
      .prepare(
        'INSERT INTO ai_usage (at, project_id, task, model, input_tokens, output_tokens, cache_read, cache_write, cost_usd) VALUES (?,?,?,?,?,?,?,?,?)'
      )
      .run('2026-11-30T23:59:59.000Z', 0, 't', 'm', 1, 1, 0, 0, 100)
    lib.db
      .prepare(
        'INSERT INTO ai_usage (at, project_id, task, model, input_tokens, output_tokens, cache_read, cache_write, cost_usd) VALUES (?,?,?,?,?,?,?,?,?)'
      )
      .run('2026-12-01T00:00:00.000Z', 0, 't', 'm', 1, 1, 0, 0, 3)
    expect(sink.spentThisMonth()).toBe(3)
    expect(monthStartIso(new Date('2026-12-15T12:00:00Z'))).toBe('2026-12-01T00:00:00.000Z')
  })
})

describe('settings', () => {
  it('has sensible defaults and keeps valid changes', () => {
    expect(loadAiSettings(lib)).toEqual(DEFAULT_AI_SETTINGS)
    const next = saveAiSettings(lib, { qualityModel: 'claude-opus-5-5', monthlyLimitUsd: 12.345 })
    expect(next.qualityModel).toBe('claude-opus-5-5')
    expect(next.monthlyLimitUsd).toBe(12.345)
    expect(loadAiSettings(lib)).toEqual(next)
  })

  it('never turns a small limit into "no limit"', () => {
    expect(saveAiSettings(lib, { monthlyLimitUsd: 0.00001 }).monthlyLimitUsd).toBe(0.0001)
    expect(saveAiSettings(lib, { monthlyLimitUsd: 0.004 }).monthlyLimitUsd).toBe(0.004)
    expect(saveAiSettings(lib, { monthlyLimitUsd: 0 }).monthlyLimitUsd).toBe(0)
  })

  it('ignores anything invalid', () => {
    const next = saveAiSettings(lib, {
      qualityModel: 'gpt-4',
      fastModel: 7,
      monthlyLimitUsd: -5,
      useFallbacks: 'yes'
    })
    expect(next).toEqual(DEFAULT_AI_SETTINGS)
    expect(saveAiSettings(lib, null)).toEqual(DEFAULT_AI_SETTINGS)
    expect(saveAiSettings(lib, { monthlyLimitUsd: Infinity }).monthlyLimitUsd).toBe(
      DEFAULT_AI_SETTINGS.monthlyLimitUsd
    )
  })

  it('survives corrupt stored settings', () => {
    lib.setSetting('ai_settings', '{broken')
    expect(loadAiSettings(lib)).toEqual(DEFAULT_AI_SETTINGS)
  })
})

describe('KeyVault', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mw-vault-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  /** XOR "encryption": enough to prove the file is not plain text */
  const crypto = (available = true): CryptoLike => ({
    isAvailable: () => available,
    encrypt: (s) => Buffer.from(Buffer.from(s, 'utf8').map((b) => b ^ 0x5a)),
    decrypt: (b) => Buffer.from(Buffer.from(b).map((x) => x ^ 0x5a)).toString('utf8')
  })

  it('stores the key encrypted and reads it back', () => {
    const file = join(dir, 'ai-key.bin')
    const v = new KeyVault(file, crypto(), {})
    expect(v.status()).toEqual({ hasKey: false, source: 'none', hint: '', canStore: true })
    v.save('  sk-ant-secret-key-ABCD  ')
    expect(v.get()).toBe('sk-ant-secret-key-ABCD')
    expect(v.status()).toMatchObject({ hasKey: true, source: 'stored', hint: 'ABCD' })
    // the secret is not in the file in the clear
    expect(readFileSync(file).toString('utf8')).not.toContain('secret')
    // a new vault instance (a restart) finds it
    expect(new KeyVault(file, crypto(), {}).get()).toBe('sk-ant-secret-key-ABCD')
  })

  it('never exposes more than the last four characters in the status', () => {
    const v = new KeyVault(join(dir, 'k'), crypto(), {})
    v.save('sk-ant-secret-key-ABCD')
    expect(JSON.stringify(v.status())).not.toContain('secret')
  })

  it('refuses to write the key unencrypted, and offers session-only use', () => {
    const file = join(dir, 'k')
    const v = new KeyVault(file, crypto(false), {})
    expect(() => v.save('sk-ant-secret-key-ABCD')).toThrow(/cannot encrypt/)
    expect(existsSync(file)).toBe(false)
    v.useForSession('sk-ant-secret-key-ABCD')
    expect(v.get()).toBe('sk-ant-secret-key-ABCD')
    expect(v.status()).toMatchObject({ source: 'session', canStore: false })
    expect(new KeyVault(file, crypto(false), {}).get()).toBeNull() // gone after a restart
  })

  it('falls back to the environment and ranks the sources', () => {
    const file = join(dir, 'k')
    const v = new KeyVault(file, crypto(), {
      ANTHROPIC_API_KEY: 'sk-env-key-0000'
    } as NodeJS.ProcessEnv)
    expect(v.status()).toMatchObject({ source: 'env', hint: '0000' })
    v.useForSession('sk-session-key-1111')
    expect(v.get()).toBe('sk-session-key-1111')
    v.save('sk-stored-key-2222')
    expect(v.get()).toBe('sk-stored-key-2222')
    v.clear()
    expect(v.get()).toBe('sk-env-key-0000')
  })

  it('treats an unreadable file as no key', () => {
    const file = join(dir, 'k')
    writeFileSync(file, 'garbage')
    const throwing: CryptoLike = {
      isAvailable: () => true,
      encrypt: () => Buffer.alloc(0),
      decrypt: () => {
        throw new Error('bad')
      }
    }
    expect(new KeyVault(file, throwing, {}).get()).toBeNull()
  })

  it('restricts the file to its owner where the system allows it', () => {
    if (process.platform === 'win32') return
    const file = join(dir, 'k')
    new KeyVault(file, crypto(), {}).save('sk-ant-secret-key-ABCD')
    expect(statSync(file).mode & 0o077).toBe(0)
  })

  it('rejects things that cannot be a key', () => {
    for (const bad of [
      '',
      'short',
      'has space inside key',
      'line\nbreak-in-key-0000',
      'ünïcödé-key-0000000'
    ]) {
      expect(() => validateKey(bad), bad).toThrow()
    }
    expect(validateKey('  sk-ant-api03-abcdefghij  ')).toBe('sk-ant-api03-abcdefghij')
  })
})
