import { CheckError, classifyMessage } from '../../core/checks/errors'
import {
  parseCopyscape,
  parseCopyscapeBalance,
  parseGptzero,
  parseGptzeroUsage,
  parseOriginalityBalance,
  parseOriginalityDetection,
  parseOriginalityPlagiarism
} from '../../core/checks/parse'
import type {
  CheckProvider,
  DetectProvider,
  DetectionResult,
  PlagiarismProvider,
  PlagiarismResult
} from '../../core/checks/types'
import { wordList } from '../../core/text/readability'

/**
 * The three services. Each call sends the text, reads the reply with the strict parsers in
 * core, and turns every failure into a CheckError the page can show.
 *
 * Two rules matter because these calls cost money:
 *  - a paid request is never retried automatically (a reply lost after the service charged
 *    would be charged again), and
 *  - a key never appears in an error message, even though Copyscape wants it in the URL.
 */

export const DEFAULT_BASE_URLS: Record<CheckProvider, string> = {
  copyscape: 'https://www.copyscape.com',
  originality: 'https://api.originality.ai/api/v3',
  gptzero: 'https://api.gptzero.me'
}

export interface Credentials {
  key: string
  /** Copyscape only */
  username?: string
}

export interface CallOptions {
  signal?: AbortSignal
  /** Copyscape: search a sample page for free instead of the article */
  testMode?: boolean
  /** Copyscape: refuse to spend more than this on one check (dollars, 0 = no limit) */
  maxSpendUsd?: number
  /** Originality.ai: which AI model to use for detection */
  originalityModel?: string
}

export interface ProviderDeps {
  fetch?: typeof fetch
  baseUrls?: Partial<Record<CheckProvider, string>>
  timeoutMs?: number
}

const DEFAULT_TIMEOUT = 120_000

export class CheckProviders {
  private readonly doFetch: typeof fetch
  private readonly bases: Record<CheckProvider, string>
  private readonly timeoutMs: number

  constructor(deps: ProviderDeps = {}) {
    this.doFetch = deps.fetch ?? globalThis.fetch.bind(globalThis)
    this.bases = { ...DEFAULT_BASE_URLS, ...deps.baseUrls }
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT
  }

  // ------------------------------------------------------------------------ HTTP

  /** One request. Returns the parsed JSON body; throws a CheckError for anything else. */
  private async request(
    provider: CheckProvider,
    url: string,
    init: RequestInit,
    signal?: AbortSignal
  ): Promise<unknown> {
    const timeout = AbortSignal.timeout(this.timeoutMs)
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
    let res: Response
    try {
      res = await this.doFetch(url, { ...init, signal: combined })
    } catch (e) {
      if (signal?.aborted) throw new CheckError('cancelled', 'Cancelled.')
      if (timeout.aborted)
        throw new CheckError(
          'network',
          'The service took too long to answer. The check may still have been charged: look at your balance before trying again.'
        )
      // the error text of a failed fetch can contain the URL, which holds the Copyscape key
      void e
      throw new CheckError(
        'network',
        'Could not reach the service. Check your internet connection and try again.'
      )
    }
    const raw = await res.text().catch(() => '')
    const body: unknown = (() => {
      try {
        return raw ? JSON.parse(raw) : null
      } catch {
        return null
      }
    })()
    if (res.ok) {
      if (body === null)
        throw new CheckError('bad-reply', 'The service sent a reply MagicWords could not read.')
      return body
    }
    throw this.httpError(provider, res.status, body)
  }

  private httpError(provider: CheckProvider, status: number, body: unknown): CheckError {
    const o = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
    const said = [o.error, o.message, o.detail].find((x) => typeof x === 'string') as
      string | undefined
    const name =
      provider === 'originality'
        ? 'Originality.ai'
        : provider === 'gptzero'
          ? 'GPTZero'
          : 'Copyscape'
    const tail = said ? ` ${name} says: ${said.slice(0, 200)}` : ''
    if (status === 401 || status === 403)
      return new CheckError('auth', `${name} did not accept the API key.${tail}`)
    if (status === 402 || o.code === 'out_of_credits')
      return new CheckError('credits', `${name} says you are out of credits.`)
    if (status === 429)
      return said && /credit|word limit|quota/i.test(said)
        ? new CheckError('credits', `${name} says you have used up your allowance.${tail}`)
        : new CheckError(
            'rate-limit',
            `${name} says too many requests.${tail} Wait a little and try again.`
          )
    if (status >= 500)
      return new CheckError('server', `${name} had a problem on its side (${status}).${tail}`)
    return new CheckError(
      said ? classifyMessage(said) : 'bad-request',
      `${name} refused the request (${status}).${tail}`
    )
  }

  // ------------------------------------------------------------------- plagiarism

  async plagiarism(
    provider: PlagiarismProvider,
    text: string,
    creds: Credentials,
    opts: CallOptions = {}
  ): Promise<PlagiarismResult> {
    const words = wordList(text).length
    if (provider === 'copyscape') {
      if (!creds.username?.trim())
        throw new CheckError('no-key', 'Enter your Copyscape username in Paid checks settings.')
      const q = new URLSearchParams({
        u: creds.username.trim(),
        k: creds.key,
        o: 'csearch',
        e: 'UTF-8',
        f: 'json',
        c: '3'
      })
      if (opts.maxSpendUsd && opts.maxSpendUsd > 0) q.set('l', opts.maxSpendUsd.toFixed(2))
      if (opts.testMode) q.set('x', '1')
      const body = await this.request(
        'copyscape',
        `${this.bases.copyscape}/api/?${q.toString()}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          body: text
        },
        opts.signal
      )
      const r = parseCopyscape(body, { testMode: opts.testMode === true })
      return opts.testMode ? r : { ...r, checkedWords: r.checkedWords || words }
    }
    const body = await this.originalityScan(creds, text, { ai: false, plagiarism: true }, opts)
    const r = parseOriginalityPlagiarism(body)
    return { ...r, checkedWords: words }
  }

  // -------------------------------------------------------------------- detection

  async detect(
    provider: DetectProvider,
    text: string,
    creds: Credentials,
    opts: CallOptions = {}
  ): Promise<DetectionResult> {
    if (provider === 'gptzero') {
      const body = await this.request(
        'gptzero',
        `${this.bases.gptzero}/v2/predict/text`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-api-key': creds.key },
          body: JSON.stringify({ document: text })
        },
        opts.signal
      )
      return parseGptzero(body)
    }
    const body = await this.originalityScan(creds, text, { ai: true, plagiarism: false }, opts)
    return parseOriginalityDetection(body)
  }

  private originalityScan(
    creds: Credentials,
    text: string,
    what: { ai: boolean; plagiarism: boolean },
    opts: CallOptions
  ): Promise<unknown> {
    return this.request(
      'originality',
      `${this.bases.originality}/scan`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-OAI-API-KEY': creds.key },
        body: JSON.stringify({
          title: 'MagicWords check',
          content: text,
          check_ai: what.ai,
          check_plagiarism: what.plagiarism,
          check_facts: false,
          check_readability: false,
          check_grammar: false,
          // do not keep the article on Originality.ai's side; the result is saved here
          storeScan: false,
          aiModelVersion: opts.originalityModel || 'model-5.0'
        })
      },
      opts.signal
    )
  }

  // ---------------------------------------------------------------- connection test

  /** Checks the key and says what is left on the account, without running a paid check. */
  async test(provider: CheckProvider, creds: Credentials, signal?: AbortSignal): Promise<string> {
    if (provider === 'copyscape') {
      if (!creds.username?.trim())
        throw new CheckError('no-key', 'Enter your Copyscape username first.')
      const q = new URLSearchParams({
        u: creds.username.trim(),
        k: creds.key,
        o: 'balance',
        f: 'json'
      })
      const b = parseCopyscapeBalance(
        await this.request(
          'copyscape',
          `${this.bases.copyscape}/api/?${q.toString()}`,
          { method: 'GET' },
          signal
        )
      )
      return `It works. Your Copyscape balance is $${b.usd.toFixed(2)}.`
    }
    if (provider === 'originality') {
      const b = parseOriginalityBalance(
        await this.request(
          'originality',
          `${this.bases.originality}/account/balance`,
          { method: 'GET', headers: { 'X-OAI-API-KEY': creds.key } },
          signal
        )
      )
      return `It works. You have ${Math.round(b.credits).toLocaleString('en-US')} Originality.ai credits.`
    }
    const u = parseGptzeroUsage(
      await this.request(
        'gptzero',
        `${this.bases.gptzero}/v3/usage-stats`,
        { method: 'GET', headers: { 'x-api-key': creds.key } },
        signal
      )
    )
    return u.creditsLeft === null
      ? `It works. Your GPTZero plan (${u.plan || 'API'}) is billed by usage.`
      : `It works. You have ${Math.round(u.creditsLeft).toLocaleString('en-US')} GPTZero credits left (${u.plan || 'plan'}).`
  }
}
