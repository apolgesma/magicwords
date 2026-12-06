import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { NO_USAGE, PROVIDERS, formatUsd, type AiProvider } from '../../core/ai/models'
import {
  IMAGE_MODELS,
  IMAGE_PRICES_AS_OF,
  geminiImageRequest,
  imagePrice,
  openAiImageRequest,
  parseGeminiImage,
  parseOpenAiImage,
  type Aspect,
  type ImageAiProvider,
  type ImageModel
} from '../../core/images/ai'
import { extOf, imageInfo, mimeOf, type ImageInfo } from '../../core/images/info'
import {
  STOCK_NAMES,
  StockParseError,
  parsePexelsSearch,
  parseUnsplashSearch,
  type Orientation,
  type StockPage,
  type StockProvider
} from '../../core/images/stock'
import { DEFAULT_BASE, httpError } from '../ai/providers'
import { monthStartIso } from '../ai/client'
import { AiError } from '../ai/errors'
import { loadAiSettings } from '../ai/settings'
import type { KeyStatus, KeyVault } from '../ai/vault'
import type { AiUsageEvent } from '../db/library'
import { loadImageSettings, modelFor, saveImageSettings, type ImageSettings } from './settings'

/**
 * Pictures for articles: searching Unsplash and Pexels (the user's own free keys), making
 * pictures with OpenAI or Google (the keys the writing features use), and fetching pictures
 * again when an article is exported to Word.
 *
 * A made picture is held here until the user inserts it, and only then written to the images
 * folder, so pictures that were tried and dropped leave nothing behind. Making one costs money:
 * it counts towards the monthly AI limit and is never retried automatically.
 */

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export interface ImageStore {
  getSetting(key: string): string | undefined
  setSetting(key: string, value: string): void
  recordAiUsage(e: AiUsageEvent): void
  aiSpendSince(sinceIso: string): number
}

export const DEFAULT_STOCK_BASE: Record<StockProvider, string> = {
  unsplash: 'https://api.unsplash.com',
  pexels: 'https://api.pexels.com/v1'
}

export interface ImagesStatus {
  /** the photo sites' keys */
  keys: Record<StockProvider, KeyStatus>
  /** an OpenAI or Google key is set up (in AI settings) */
  aiKeys: Record<ImageAiProvider, boolean>
  settings: ImageSettings
  models: readonly ImageModel[]
  pricesAsOf: string
  /** where inserted AI pictures are saved */
  folder: string
}

export interface GeneratedImage {
  id: string
  /** for showing it before it is inserted */
  dataUrl: string
  width: number
  height: number
  provider: ImageAiProvider
  model: string
  costUsd: number
}

export interface LoadedImage {
  data: Buffer
  info: ImageInfo
}

export interface ImageServiceDeps {
  store: ImageStore
  stockVaults: Record<StockProvider, KeyVault>
  aiVaults: Record<AiProvider, KeyVault>
  /** where inserted AI pictures are written */
  folder: string
  fetch?: FetchLike
  /** only the self-test and the tests point these at a stand-in */
  baseUrls?: Partial<Record<StockProvider | ImageAiProvider, string>>
  timeoutMs?: number
}

const PER_PAGE = 24
/** the biggest picture fetched for an export */
const MAX_IMAGE_BYTES = 25 * 1024 * 1024
/** made pictures waiting to be inserted */
const MAX_PENDING = 8

const ORIENT_UNSPLASH: Record<Orientation, string | null> = {
  any: null,
  landscape: 'landscape',
  portrait: 'portrait',
  square: 'squarish'
}

/** a file name from the alt text: "herbal-tea-in-a-glass-cup-20261207-1430.jpg" */
export function pictureFileName(alt: string, ext: string, now = new Date()): string {
  const words =
    alt
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50)
      .replace(/-+$/, '') || 'picture'
  const p = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`
  return `${words}-${stamp}.${ext}`
}

export class ImageService {
  private readonly doFetch: FetchLike
  private readonly bases: Record<StockProvider | ImageAiProvider, string>
  private readonly timeoutMs: number
  private readonly pending = new Map<string, LoadedImage>()

  constructor(private readonly deps: ImageServiceDeps) {
    this.doFetch = deps.fetch ?? ((u, i) => fetch(u, i))
    this.bases = { ...DEFAULT_STOCK_BASE, ...DEFAULT_BASE, ...deps.baseUrls }
    this.timeoutMs = deps.timeoutMs ?? 120_000
  }

  get vaults(): Record<StockProvider, KeyVault> {
    return this.deps.stockVaults
  }

  get folder(): string {
    return this.deps.folder
  }

  status(): ImagesStatus {
    const v = this.deps.stockVaults
    const ai = this.deps.aiVaults
    return {
      keys: { unsplash: v.unsplash.status(), pexels: v.pexels.status() },
      aiKeys: { openai: ai.openai.status().hasKey, google: ai.google.status().hasKey },
      settings: loadImageSettings(this.deps.store),
      models: IMAGE_MODELS,
      pricesAsOf: IMAGE_PRICES_AS_OF,
      folder: this.deps.folder
    }
  }

  saveSettings(patch: unknown): ImageSettings {
    return saveImageSettings(this.deps.store, patch)
  }

  // ------------------------------------------------------------------ HTTP

  private async get(
    name: string,
    url: string,
    init: RequestInit,
    signal?: AbortSignal
  ): Promise<Response> {
    const timeout = AbortSignal.timeout(this.timeoutMs)
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
    try {
      return await this.doFetch(url, { ...init, signal: combined })
    } catch {
      if (signal?.aborted) throw new AiError('cancelled', 'Cancelled.')
      if (timeout.aborted)
        throw new AiError('network', `${name} took too long to answer. Try again.`, true)
      throw new AiError(
        'network',
        `Could not reach ${name}. Check your internet connection and try again.`,
        true
      )
    }
  }

  // ---------------------------------------------------------- photo sites

  private stockKey(provider: StockProvider): string {
    const key = this.deps.stockVaults[provider].get()
    if (!key)
      throw new AiError(
        'no-key',
        `Add your ${STOCK_NAMES[provider]} key first. It is free: the link is next to the box.`
      )
    return key
  }

  private stockHeaders(provider: StockProvider, key: string): Record<string, string> {
    return provider === 'unsplash'
      ? { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' }
      : { Authorization: key }
  }

  private async stockError(provider: StockProvider, res: Response): Promise<AiError> {
    const name = STOCK_NAMES[provider]
    const body = (await res.text().catch(() => '')).slice(0, 300)
    const raw = ((): string => {
      try {
        const o = JSON.parse(body) as { errors?: unknown; error?: unknown }
        return Array.isArray(o.errors) ? o.errors.join(' ') : String(o.error ?? '')
      } catch {
        return body
      }
    })()
    const said = raw.replace(/\s+/g, ' ').trim().slice(0, 200)
    // Unsplash answers 403 "Rate Limit Exceeded" when a demo key has used its hour
    if (res.status === 429 || /rate limit/i.test(said))
      return new AiError(
        'rate-limit',
        `${name} says the key has made too many searches for now. Wait a while and try again.`
      )
    if (res.status === 401 || res.status === 403)
      return new AiError(
        'auth',
        `${name} did not accept the key.${said ? ` It says: ${said}` : ''}`
      )
    if (res.status >= 500)
      return new AiError('overloaded', `${name} had a problem on its side (${res.status}).`, true)
    return new AiError(
      'bad-request',
      `${name} refused the search (${res.status})${said ? `: ${said}` : '.'}`
    )
  }

  async search(
    provider: StockProvider,
    query: string,
    page: number,
    orientation: Orientation,
    signal?: AbortSignal,
    perPage = PER_PAGE
  ): Promise<StockPage> {
    const q = query.trim()
    if (!q) throw new AiError('bad-request', 'Type what the photo should show.')
    const key = this.stockKey(provider)
    const params = new URLSearchParams({ query: q, page: String(page), per_page: String(perPage) })
    if (provider === 'unsplash') {
      const o = ORIENT_UNSPLASH[orientation]
      if (o) params.set('orientation', o)
      params.set('content_filter', 'high')
    } else if (orientation !== 'any') params.set('orientation', orientation)
    const path = provider === 'unsplash' ? '/search/photos' : '/search'
    const res = await this.get(
      STOCK_NAMES[provider],
      `${this.bases[provider]}${path}?${params}`,
      { headers: this.stockHeaders(provider, key) },
      signal
    )
    if (!res.ok) throw await this.stockError(provider, res)
    let body: unknown
    try {
      body = await res.json()
    } catch {
      throw new AiError(
        'bad-reply',
        `${STOCK_NAMES[provider]} sent a reply MagicWords could not read.`
      )
    }
    try {
      return provider === 'unsplash'
        ? parseUnsplashSearch(body, page)
        : parsePexelsSearch(body, page, perPage)
    } catch (e) {
      if (e instanceof StockParseError) throw new AiError('bad-reply', e.message)
      throw e
    }
  }

  /** A one-photo search that proves the key works; says how many searches are left. */
  async testKey(provider: StockProvider, signal?: AbortSignal): Promise<string> {
    const key = this.stockKey(provider)
    const params = new URLSearchParams({ query: 'tea', page: '1', per_page: '1' })
    const path = provider === 'unsplash' ? '/search/photos' : '/search'
    const res = await this.get(
      STOCK_NAMES[provider],
      `${this.bases[provider]}${path}?${params}`,
      { headers: this.stockHeaders(provider, key) },
      signal
    )
    if (!res.ok) throw await this.stockError(provider, res)
    const left = res.headers.get('x-ratelimit-remaining')
    const per = provider === 'unsplash' ? 'this hour' : 'this month'
    return `It works.${left && /^\d+$/.test(left) ? ` ${STOCK_NAMES[provider]} allows ${left} more searches ${per}.` : ''}`
  }

  /**
   * Tell Unsplash a photo was used, as its guidelines ask. Only its own API addresses are
   * called, with the key; a failure is not worth bothering the user about.
   */
  async used(provider: StockProvider, downloadLocation: string): Promise<void> {
    if (provider !== 'unsplash' || !downloadLocation.startsWith(`${this.bases.unsplash}/`)) return
    const key = this.deps.stockVaults.unsplash.get()
    if (!key) return
    try {
      await this.get('Unsplash', downloadLocation, { headers: this.stockHeaders('unsplash', key) })
    } catch {
      /* best effort */
    }
  }

  // ------------------------------------------------------------ AI pictures

  private checkLimit(cost: number): void {
    const limit = loadAiSettings(this.deps.store).monthlyLimitUsd
    if (!(limit > 0)) return
    const spent = this.deps.store.aiSpendSince(monthStartIso())
    if (spent + cost > limit)
      throw new AiError(
        'spend-limit',
        spent >= limit
          ? `You have reached your monthly AI limit of ${formatUsd(limit)} (spent ${formatUsd(spent)}). Raise the limit in AI settings to continue.`
          : `This picture (about ${formatUsd(cost)}) would take you over your monthly AI limit of ${formatUsd(limit)}. Raise the limit in AI settings to continue.`
      )
  }

  /** What the next picture will cost with the saved settings. */
  estimate(aspect?: Aspect): number {
    const s = loadImageSettings(this.deps.store)
    return imagePrice(s.aiProvider, modelFor(s, s.aiProvider), s.quality, aspect ?? s.aspect)
  }

  async generate(input: {
    prompt: string
    aspect: Aspect
    projectId: number
    signal?: AbortSignal
  }): Promise<GeneratedImage> {
    const prompt = input.prompt.trim()
    if (!prompt) throw new AiError('bad-request', 'Describe the picture first.')
    const s = loadImageSettings(this.deps.store)
    const provider = s.aiProvider
    const model = modelFor(s, provider)
    const name = PROVIDERS[provider].name
    const key = this.deps.aiVaults[provider].get()
    if (!key)
      throw new AiError(
        'no-key',
        `Add your ${name} key in AI settings to make pictures with ${name}.`
      )
    const cost = imagePrice(provider, model, s.quality, input.aspect)
    this.checkLimit(cost)

    const [url, init] =
      provider === 'openai'
        ? [
            `${this.bases.openai}/images/generations`,
            {
              method: 'POST',
              headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
              body: JSON.stringify(
                openAiImageRequest({ model, prompt, aspect: input.aspect, quality: s.quality })
              )
            }
          ]
        : [
            `${this.bases.google}/models/${encodeURIComponent(model)}:generateContent`,
            {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
              body: JSON.stringify(geminiImageRequest({ prompt, aspect: input.aspect }))
            }
          ]
    // one attempt only: a reply lost after the service charged would be charged again
    const res = await this.get(name, url, init, input.signal)
    const raw = await res.text().catch(() => '')
    if (!res.ok) throw httpError(provider, res.status, raw)
    let body: unknown = null
    try {
      body = JSON.parse(raw)
    } catch {
      /* handled below */
    }
    const reply = provider === 'openai' ? parseOpenAiImage(body) : parseGeminiImage(body)
    // a picture that was refused is not charged; anything that came back is
    if (!reply.ok) {
      if (!reply.refused) this.record(input.projectId, model, cost)
      throw new AiError(reply.refused ? 'refused' : 'bad-reply', reply.reason)
    }
    const data = Buffer.from(reply.base64, 'base64')
    const info = imageInfo(data)
    this.record(input.projectId, model, cost)
    if (!info) throw new AiError('bad-reply', `${name} sent something that is not a picture.`)

    const id = randomUUID()
    this.pending.set(id, { data, info })
    while (this.pending.size > MAX_PENDING) {
      const oldest = this.pending.keys().next().value as string
      this.pending.delete(oldest)
    }
    return {
      id,
      dataUrl: `data:${mimeOf(info.type)};base64,${reply.base64}`,
      width: info.width,
      height: info.height,
      provider,
      model,
      costUsd: cost
    }
  }

  private record(projectId: number, model: string, costUsd: number): void {
    this.deps.store.recordAiUsage({ projectId, task: 'image', model, usage: NO_USAGE, costUsd })
  }

  /** Write a made picture to the images folder; returns the address to put in the article. */
  async save(id: string, alt: string): Promise<{ src: string; path: string }> {
    const img = this.pending.get(id)
    if (!img) throw new Error('That picture is no longer available. Make it again.')
    mkdirSync(this.deps.folder, { recursive: true })
    const file = pictureFileName(alt, extOf(img.info.type))
    let path = join(this.deps.folder, file)
    for (let i = 2; existsSync(path); i++)
      path = join(this.deps.folder, file.replace(/(\.\w+)$/, `-${i}$1`))
    await writeFile(path, img.data, { flag: 'wx' })
    this.pending.delete(id)
    return { src: pathToFileURL(path).href, path }
  }

  // -------------------------------------------------------- pictures for export

  /**
   * The picture at an article's image address: a web address or a file on this computer.
   * Null if it cannot be had or is not a picture; exports then leave a note in its place.
   */
  async load(src: string, signal?: AbortSignal): Promise<LoadedImage | null> {
    try {
      let data: Buffer
      if (/^file:\/\//i.test(src)) {
        const path = fileURLToPath(src)
        if (statSync(path).size > MAX_IMAGE_BYTES) return null
        data = await readFile(path)
      } else if (/^https?:\/\//i.test(src)) {
        const timeout = AbortSignal.timeout(30_000)
        const res = await this.doFetch(src, {
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout
        })
        if (!res.ok) return null
        if (Number(res.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) return null
        data = Buffer.from(await res.arrayBuffer())
        if (data.length > MAX_IMAGE_BYTES) return null
      } else return null
      const info = imageInfo(data)
      return info ? { data, info } : null
    } catch {
      return null
    }
  }
}
