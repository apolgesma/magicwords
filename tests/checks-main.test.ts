import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FAKE_KEYS, startFakeChecks, type FakeChecks } from '../scripts/fakeChecks.mjs'
import { CheckError } from '../src/core/checks/errors'
import type { CheckProvider } from '../src/core/checks/types'
import { Library } from '../src/main/db/library'
import { KeyVault, type CryptoLike } from '../src/main/ai/vault'
import { CheckProviders, type Credentials } from '../src/main/checks/providers'
import { ChecksService } from '../src/main/checks/service'
import {
  DEFAULT_CHECKS_SETTINGS,
  loadChecksSettings,
  saveChecksSettings
} from '../src/main/checks/settings'

let fake: FakeChecks

beforeAll(async () => {
  fake = await startFakeChecks()
})
afterAll(async () => {
  fake.closeAllConnections()
  await fake.close()
})
beforeEach(() => {
  fake.requests.length = 0
})

const providers = (timeoutMs?: number): CheckProviders =>
  new CheckProviders({
    baseUrls: { copyscape: fake.url, originality: `${fake.url}/api/v3`, gptzero: fake.url },
    timeoutMs
  })

const copyscape: Credentials = FAKE_KEYS.copyscape.username
  ? { key: FAKE_KEYS.copyscape.key, username: FAKE_KEYS.copyscape.username }
  : { key: '' }
const originality: Credentials = { key: FAKE_KEYS.originality }
const gptzero: Credentials = { key: FAKE_KEYS.gptzero }

/** an article of about 60 words; one sentence is "copied", one reads like AI */
const COPIED = 'Fresh bergamot oil gives Earl Grey its famous citrus scent and a floral lift.'
const AI_LIKE = 'Moreover, we must delve into the rich tapestry of tea culture across the world.'
const PLAIN = 'I brewed three pots on Tuesday and the second one was the best by far.'
const article = [PLAIN, COPIED, AI_LIKE, PLAIN, PLAIN, PLAIN, PLAIN, PLAIN].join(' ')

const errorOf = async (p: Promise<unknown>): Promise<CheckError> => {
  try {
    await p
  } catch (e) {
    if (e instanceof CheckError) return e
    throw e
  }
  throw new Error('expected a CheckError')
}

describe('Copyscape over HTTP', () => {
  it('searches the text, finds the copied sentence and reads the cost', async () => {
    const r = await providers().plagiarism('copyscape', article, copyscape)
    expect(r.provider).toBe('copyscape')
    expect(r.matches).toHaveLength(1)
    expect(r.matches[0]?.url).toBe('https://tea-blog.example/bergamot-guide')
    expect(r.matches[0]?.title).toBe('The Bergamot Guide')
    expect(r.matches[0]?.matched.join(' ')).toContain('bergamot')
    expect(r.percentMatched).toBeGreaterThan(0)
    expect(r.costUsd).toBeGreaterThan(0)
    expect(r.testMode).toBe(false)
    const sent = fake.requests[0]
    expect(sent?.query).toMatchObject({
      o: 'csearch',
      e: 'UTF-8',
      f: 'json',
      c: '3',
      u: 'fakeuser'
    })
    expect(sent?.bytes).toBe(Buffer.byteLength(article))
    expect(sent?.query.x).toBeUndefined()
  })

  it('reports no matches for clean text', async () => {
    const r = await providers().plagiarism('copyscape', [PLAIN, PLAIN, PLAIN].join(' '), copyscape)
    expect(r.matches).toEqual([])
    expect(r.percentMatched).toBe(0)
  })

  it('uses test mode for free and says the result is not about the article', async () => {
    const r = await providers().plagiarism('copyscape', article, copyscape, { testMode: true })
    expect(r.testMode).toBe(true)
    expect(r.costUsd).toBe(0)
    expect(fake.requests[0]?.query.x).toBe('1')
  })

  it('sends the spend limit, and a limit that is too low stops the check', async () => {
    const e = await errorOf(
      providers().plagiarism('copyscape', article, copyscape, { maxSpendUsd: 0.04 })
    )
    expect(e.code).toBe('limit')
    expect(fake.requests[0]?.query.l).toBe('0.04')
    const ok = await providers().plagiarism('copyscape', article, copyscape, { maxSpendUsd: 0.5 })
    expect(ok.matches).toHaveLength(1)
  })

  it('maps a wrong key or username to auth and never repeats the key', async () => {
    const e = await errorOf(
      providers().plagiarism('copyscape', article, { ...copyscape, key: 'wrong-key-123456' })
    )
    expect(e.code).toBe('auth')
    expect(e.message).not.toContain('wrong-key-123456')
  })

  it('needs a username', async () => {
    const e = await errorOf(providers().plagiarism('copyscape', article, { key: copyscape.key }))
    expect(e.code).toBe('no-key')
  })

  it('maps server errors and out-of-credits', async () => {
    expect(
      (
        await errorOf(
          providers().plagiarism('copyscape', `${article} TRIGGER_SERVER_ERROR`, copyscape)
        )
      ).code
    ).toBe('server')
    expect(
      (
        await errorOf(
          providers().plagiarism('copyscape', `${article} TRIGGER_OUT_OF_CREDITS`, copyscape)
        )
      ).code
    ).toBe('credits')
  })

  it('says "out of credits" once, without repeating what the service said', async () => {
    const e = await errorOf(
      providers().plagiarism('copyscape', `${article} TRIGGER_OUT_OF_CREDITS`, copyscape)
    )
    expect(e.message).toBe('Copyscape says you are out of credits.')
  })

  it('can be cancelled, and a timeout warns that the check may have been charged', async () => {
    const ctrl = new AbortController()
    const p = providers().plagiarism('copyscape', `${article} TRIGGER_SLOW`, copyscape, {
      signal: ctrl.signal
    })
    setTimeout(() => ctrl.abort(), 100)
    expect((await errorOf(p)).code).toBe('cancelled')

    const slow = await errorOf(
      providers(300).plagiarism('copyscape', `${article} TRIGGER_SLOW`, copyscape)
    )
    expect(slow.code).toBe('network')
    expect(slow.message).toMatch(/may still have been charged/)
  })

  it('does not leak the key when the service cannot be reached', async () => {
    const dead = new CheckProviders({ baseUrls: { copyscape: 'http://127.0.0.1:1' } })
    const e = await errorOf(dead.plagiarism('copyscape', article, copyscape))
    expect(e.code).toBe('network')
    expect(e.message).not.toContain(copyscape.key)
    expect(e.message).not.toContain('127.0.0.1')
  })

  it('tests the key with a balance lookup, which is free', async () => {
    expect(await providers().test('copyscape', copyscape)).toMatch(/\$12\.50/)
    expect(fake.requests[0]?.query.o).toBe('balance')
    expect(
      (await errorOf(providers().test('copyscape', { ...copyscape, key: 'nope-nope-nope' }))).code
    ).toBe('auth')
  })
})

describe('Originality.ai over HTTP', () => {
  it('asks for plagiarism only, and does not ask the service to keep the article', async () => {
    const r = await providers().plagiarism('originality', article, originality)
    expect(r.matches[0]?.url).toBe('https://tea-blog.example/bergamot-guide')
    expect(r.percentMatched).toBeGreaterThan(0)
    expect(r.checkedWords).toBeGreaterThan(50)
    expect(r.credits).toBeGreaterThan(0)
    expect(fake.requests[0]?.flags).toEqual({
      ai: false,
      plagiarism: true,
      facts: false,
      store: false
    })
  })

  it('asks for AI detection only, with the chosen model, and flags the AI-sounding sentence', async () => {
    const r = await providers().detect('originality', article, originality, {
      originalityModel: 'model-5.0-max'
    })
    expect(r.provider).toBe('originality')
    expect(r.sentences.filter((s) => s.flagged).map((s) => s.text)).toEqual([AI_LIKE])
    expect(r.flaggedPercent).toBeGreaterThan(0)
    expect(fake.requests[0]?.flags).toMatchObject({ ai: true, plagiarism: false })
    expect(fake.requests[0]?.model).toBe('model-5.0-max')
  })

  it('maps a wrong key to auth and short text to too-short', async () => {
    expect(
      (await errorOf(providers().detect('originality', article, { key: 'bad-bad-bad-bad' }))).code
    ).toBe('auth')
    expect(
      (await errorOf(providers().detect('originality', 'Only a few words here.', originality))).code
    ).toBe('too-short')
  })

  it('maps out-of-credits', async () => {
    const e = await errorOf(
      providers().detect('originality', `${article} TRIGGER_OUT_OF_CREDITS`, originality)
    )
    expect(e.code).toBe('credits')
  })

  it('reports the credit balance', async () => {
    expect(await providers().test('originality', originality)).toMatch(
      /8,646 Originality\.ai credits/
    )
  })
})

describe('GPTZero over HTTP', () => {
  it('sends only the document and reads the per-sentence flags', async () => {
    const r = await providers().detect('gptzero', article, gptzero)
    expect(r.label).toBe('mixed')
    expect(r.confidence).toBe('high')
    expect(r.sentences.filter((s) => s.flagged).map((s) => s.text)).toEqual([AI_LIKE])
    expect(fake.requests[0]?.keys).toEqual(['document'])
  })

  it('says human for human text', async () => {
    const r = await providers().detect('gptzero', [PLAIN, PLAIN, PLAIN].join(' '), gptzero)
    expect(r.label).toBe('human')
    expect(r.flaggedPercent).toBe(0)
  })

  it('maps a missing key to auth and a bad one to auth', async () => {
    expect(
      (await errorOf(providers().detect('gptzero', article, { key: 'wrong-wrong-wrong' }))).code
    ).toBe('auth')
  })

  it('reports remaining credits', async () => {
    expect(await providers().test('gptzero', gptzero)).toMatch(/4,200 GPTZero credits/)
  })
})

// ---------------------------------------------------------------------------------- service

const xor = (b: Buffer): Buffer => Buffer.from(b.map((x) => x ^ 0x5a))
const crypto: CryptoLike = {
  isAvailable: () => true,
  encrypt: (s) => xor(Buffer.from(s, 'utf8')),
  decrypt: (b) => xor(b).toString('utf8')
}

describe('ChecksService', () => {
  let dir: string
  let lib: Library
  let svc: ChecksService

  const mkService = (): ChecksService => {
    const vaults = Object.fromEntries(
      (['copyscape', 'originality', 'gptzero'] as CheckProvider[]).map((p) => [
        p,
        new KeyVault(join(dir, `${p}.bin`), crypto, {}, `${p.toUpperCase()}_API_KEY`)
      ])
    ) as Record<CheckProvider, KeyVault>
    return new ChecksService({ library: lib, vaults, providers: providers() })
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mw-checks-'))
    lib = new Library(':memory:')
    svc = mkService()
    svc.saveSettings({ copyscapeUsername: FAKE_KEYS.copyscape.username })
    svc.vaults.copyscape.save(FAKE_KEYS.copyscape.key)
    svc.vaults.originality.save(FAKE_KEYS.originality)
    svc.vaults.gptzero.save(FAKE_KEYS.gptzero)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const req = (over: object = {}) => ({
    requestId: 'r1',
    text: article,
    articleId: 0,
    projectId: 0,
    ...over
  })

  it('refuses to run without a key, with a message that names the service', async () => {
    svc.vaults.copyscape.clear()
    const e = await errorOf(svc.runPlagiarism(req()))
    expect(e.code).toBe('no-key')
    expect(e.message).toMatch(/Copyscape/)
    expect(fake.requests).toHaveLength(0)
  })

  it('refuses text that is too short or too long before spending anything', async () => {
    expect((await errorOf(svc.runPlagiarism(req({ text: 'just a few words' })))).code).toBe(
      'too-short'
    )
    expect((await errorOf(svc.runDetection(req({ text: 'word '.repeat(30) })))).code).toBe(
      'too-short'
    )
    expect((await errorOf(svc.runPlagiarism(req({ text: 'a '.repeat(80_000) })))).code).toBe(
      'too-long'
    )
    expect(fake.requests).toHaveLength(0)
  })

  it('runs a check with the chosen provider, saves it, and reads it back for the article', async () => {
    const a = lib.createProject('P')
    const art = lib.createArticle(a.id, 'Tea', article)
    const run = await svc.runPlagiarism(req({ articleId: art.id, projectId: a.id }))
    expect(run.result.matches).toHaveLength(1)
    expect(run.stamp.hash).toMatch(/^[0-9a-f]{8}:\d+$/)
    const saved = svc.saved(art.id)
    expect(saved.plagiarism?.result.percentMatched).toBe(run.result.percentMatched)
    expect(saved.plagiarism?.text).toBe(article)
    expect(saved.detection).toBeNull()

    await svc.runDetection(req({ articleId: art.id, projectId: a.id, provider: 'gptzero' }))
    expect(svc.saved(art.id).detection?.result.provider).toBe('gptzero')
    expect(svc.saved(0)).toEqual({ plagiarism: null, detection: null })
  })

  it('deletes saved results with the article', async () => {
    const p = lib.createProject('P')
    const art = lib.createArticle(p.id, 'Tea', article)
    await svc.runDetection(req({ articleId: art.id, projectId: p.id }))
    lib.deleteArticle(art.id)
    expect(svc.saved(art.id).detection).toBeNull()
    const n = lib.db.prepare('SELECT COUNT(*) AS n FROM check_runs').get() as { n: number }
    expect(n.n).toBe(0)
  })

  it('adds up what the paid checks cost this month, by provider', async () => {
    await svc.runPlagiarism(req())
    await svc.runDetection(req({ provider: 'originality' }))
    const s = svc.status()
    const cs = s.spend.byProvider.find((x) => x.provider === 'copyscape')
    const og = s.spend.byProvider.find((x) => x.provider === 'originality')
    expect(cs?.costUsd).toBeGreaterThan(0)
    expect(og?.credits).toBeGreaterThan(0)
    expect(s.keys.copyscape.hasKey).toBe(true)
  })

  it('uses Copyscape test mode when set, and says so in the estimate', async () => {
    svc.saveSettings({ copyscapeTestMode: true })
    expect(svc.estimate('plagiarism', article).text).toMatch(/Free/)
    const run = await svc.runPlagiarism(req())
    expect(run.result.testMode).toBe(true)
    expect(fake.requests[0]?.query.x).toBe('1')
  })

  it('estimates by provider and by what the settings say', () => {
    expect(svc.estimate('plagiarism', article).provider).toBe('copyscape')
    svc.saveSettings({ plagiarismProvider: 'originality', detectProvider: 'gptzero' })
    expect(svc.estimate('plagiarism', article).provider).toBe('originality')
    expect(svc.estimate('detect', article).provider).toBe('gptzero')
    expect(svc.estimate('detect', article, 'originality').credits).toBeGreaterThan(0)
  })

  it('compares with the project’s other articles and names the closest', () => {
    const p = lib.createProject('P')
    lib.createArticle(p.id, 'Same article', article)
    lib.createArticle(
      p.id,
      'Other',
      'Completely different words about gardens and soil in spring weather.'
    )
    const me = lib.createArticle(p.id, 'Me', article)
    const r = svc.localUniqueness(p.id, article, me.id)
    expect(r?.comparedWith).toBe('“Same article”')
    expect(r?.percentNew).toBe(0)
    expect(svc.localUniqueness(p.id, article, 0)?.percentNew).toBe(0)
    const empty = lib.createProject('Empty')
    expect(svc.localUniqueness(empty.id, article, 0)).toBeNull()
  })

  it('tests a key without running a check', async () => {
    expect(await svc.test('originality', 'r2')).toMatch(/credits/)
    expect(fake.requests[0]?.path).toBe('/api/v3/account/balance')
  })
})

describe('checks settings', () => {
  const store = (): {
    getSetting(k: string): string | undefined
    setSetting(k: string, v: string): void
  } => {
    const m = new Map<string, string>()
    return { getSetting: (k) => m.get(k), setSetting: (k, v) => void m.set(k, v) }
  }

  it('starts with Copyscape and Originality.ai', () => {
    expect(loadChecksSettings(store())).toEqual(DEFAULT_CHECKS_SETTINGS)
    expect(DEFAULT_CHECKS_SETTINGS.plagiarismProvider).toBe('copyscape')
  })

  it('ignores invalid values and keeps the rest', () => {
    const s = store()
    saveChecksSettings(s, { maxSpendUsd: 2, detectProvider: 'gptzero' })
    const next = saveChecksSettings(s, {
      plagiarismProvider: 'gptzero', // cannot check plagiarism
      detectProvider: 'nope',
      maxSpendUsd: -5,
      originalityModel: 'model-9',
      copyscapeTestMode: 'yes'
    })
    expect(next.plagiarismProvider).toBe('copyscape')
    expect(next.detectProvider).toBe('gptzero')
    expect(next.maxSpendUsd).toBe(2)
    expect(next.originalityModel).toBe('model-5.0')
    expect(next.copyscapeTestMode).toBe(false)
  })

  it('never turns a small positive spend limit into "no limit"', () => {
    const s = store()
    expect(saveChecksSettings(s, { maxSpendUsd: 0.001 }).maxSpendUsd).toBe(0.01)
    expect(saveChecksSettings(s, { maxSpendUsd: 0 }).maxSpendUsd).toBe(0)
  })

  it('survives damaged stored settings', () => {
    const s = store()
    s.setSetting('checks_settings', '{not json')
    expect(loadChecksSettings(s)).toEqual(DEFAULT_CHECKS_SETTINGS)
    s.setSetting('checks_settings', 'null')
    expect(loadChecksSettings(s)).toEqual(DEFAULT_CHECKS_SETTINGS)
  })
})
