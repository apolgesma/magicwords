import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import mammoth from 'mammoth'
import {
  geminiImageRequest,
  imagePrice,
  openAiImageRequest,
  parseGeminiImage,
  parseOpenAiImage
} from '../src/core/images/ai'
import { imageContext, searchWords } from '../src/core/images/context'
import { fitWidth, imageInfo } from '../src/core/images/info'
import {
  cleanAlt,
  imageBlock,
  imageMarkdown,
  imageSources,
  insertBlock,
  replaceImageSources
} from '../src/core/images/markdown'
import {
  creditLine,
  parsePexelsSearch,
  parseUnsplashSearch,
  withUtm
} from '../src/core/images/stock'
import { parseImagePrompt } from '../src/core/ai/parse'
import { imagePromptPrompt } from '../src/core/ai/prompts'
import { parseDocument, safeImageSrc } from '../src/core/export/document'
import { renderBodyHtml } from '../src/core/export/render'
import { addressRanges } from '../src/core/text/markdown'
import { scanSpinnable } from '../src/core/spintax/spinnable'
import { TokenMatcher } from '../src/core/tokens/matcher'
import { AiError } from '../src/main/ai/errors'
import { KeyVault, type CryptoLike } from '../src/main/ai/vault'
import type { AiUsageEvent } from '../src/main/db/library'
import { ImageService, pictureFileName, type FetchLike } from '../src/main/images/service'
import { loadImageSettings, saveImageSettings } from '../src/main/images/settings'

vi.mock('electron', () => ({ BrowserWindow: class {}, dialog: {} }))
const { buildExport, copyLocalImages } = await import('../src/main/articleExport')

/** a real 1×1 PNG */
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const PNG = Buffer.from(PNG_B64, 'base64')
/** the PNG with zero bytes after its end: still the same picture, and long enough for the parsers */
const BIG_PNG_B64 = Buffer.concat([PNG, Buffer.alloc(90)]).toString('base64')
/** the PNG's base64 repeated is not a picture, but long enough to pass the length check */
const LONG_B64 = PNG_B64.repeat(3).replace(/=/g, 'A')

const tmp: string[] = []
const tempDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'mw-img-'))
  tmp.push(d)
  return d
}
afterEach(() => {
  for (const d of tmp.splice(0)) rmSync(d, { recursive: true, force: true })
})

// ------------------------------------------------------------------ photo sites

const UNSPLASH_REPLY = {
  total: 133,
  total_pages: 7,
  results: [
    {
      id: 'abc123',
      width: 4000,
      height: 2667,
      alt_description: 'a cup of chamomile tea on a table',
      urls: {
        regular: 'https://images.unsplash.com/photo-1?w=1080',
        small: 'https://images.unsplash.com/photo-1?w=400'
      },
      links: {
        html: 'https://unsplash.com/photos/abc123',
        download_location: 'https://api.unsplash.com/photos/abc123/download?ixid=x'
      },
      user: { name: 'Jane [Doe]', links: { html: 'https://unsplash.com/@jane' } }
    },
    // unusable: no picture address
    { id: 'nope', urls: {}, links: {}, user: {} },
    // unusable: not https
    {
      id: 'http',
      urls: { regular: 'http://evil.example/x.jpg' },
      links: {},
      user: { name: 'x' }
    }
  ]
}

const PEXELS_REPLY = {
  total_results: 50,
  page: 2,
  per_page: 24,
  photos: [
    {
      id: 5,
      width: 3000,
      height: 2000,
      url: 'https://www.pexels.com/photo/tea-5/',
      photographer: 'Sam Lee',
      photographer_url: 'https://www.pexels.com/@sam',
      alt: 'herbal tea in a glass',
      src: {
        large2x: 'https://images.pexels.com/photos/5/a.jpeg?w=1880',
        medium: 'https://images.pexels.com/photos/5/a.jpeg?h=350'
      }
    }
  ]
}

describe('photo site replies', () => {
  it('reads Unsplash results, skips unusable ones and adds referral links', () => {
    const r = parseUnsplashSearch(UNSPLASH_REPLY, 1)
    expect(r.total).toBe(133)
    expect(r.totalPages).toBe(7)
    expect(r.photos).toHaveLength(1)
    const p = r.photos[0]!
    expect(p.alt).toBe('A cup of chamomile tea on a table')
    expect(p.url).toBe('https://images.unsplash.com/photo-1?w=1080')
    expect(p.thumbUrl).toContain('w=400')
    expect(p.photographerUrl).toBe(
      'https://unsplash.com/@jane?utm_source=magicwords&utm_medium=referral'
    )
    expect(p.downloadLocation).toContain('/download')
  })

  it('reads Pexels results and counts the pages', () => {
    const r = parsePexelsSearch(PEXELS_REPLY, 2, 24)
    expect(r.totalPages).toBe(3)
    expect(r.photos[0]).toMatchObject({
      id: '5',
      provider: 'pexels',
      alt: 'Herbal tea in a glass',
      photographer: 'Sam Lee',
      url: 'https://images.pexels.com/photos/5/a.jpeg?w=1880'
    })
  })

  it('refuses replies that are not search results', () => {
    expect(() => parseUnsplashSearch({ errors: ['x'] }, 1)).toThrow(/could not read/)
    expect(() => parsePexelsSearch(null, 1, 24)).toThrow(/could not read/)
  })

  it('writes the credit line each site asks for, as Markdown that parses', () => {
    const p = parseUnsplashSearch(UNSPLASH_REPLY, 1).photos[0]!
    const credit = creditLine(p)
    expect(credit).toBe(
      '*Photo by [Jane Doe](https://unsplash.com/@jane?utm_source=magicwords&utm_medium=referral) on [Unsplash](https://unsplash.com/?utm_source=magicwords&utm_medium=referral)*'
    )
    const html = renderBodyHtml(parseDocument(imageBlock(p.alt, p.url, credit)))
    expect(html).toContain('<img src="https://images.unsplash.com/photo-1?w=1080"')
    expect(html).toContain('<br /><em>Photo by </em><a href="https://unsplash.com/@jane?utm_source')
    expect(withUtm('https://a.b/?x=1')).toBe(
      'https://a.b/?x=1&utm_source=magicwords&utm_medium=referral'
    )
  })
})

// ---------------------------------------------------------------- picture bytes

describe('reading pictures', () => {
  it('knows PNG, JPEG, GIF and WebP and their sizes', () => {
    expect(imageInfo(PNG)).toEqual({ type: 'png', width: 1, height: 1 })
    const jpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc4, 0x00, 0x04, 0x00, 0x00, 0xff,
      0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03, 0x01, 0x22, 0x00
    ])
    expect(imageInfo(jpeg)).toEqual({ type: 'jpg', width: 800, height: 600 })
    const gif = Buffer.from('GIF89a\x10\x00\x20\x00', 'latin1')
    expect(imageInfo(gif)).toEqual({ type: 'gif', width: 16, height: 32 })
    const webp = Buffer.alloc(30)
    webp.write('RIFF', 0, 'latin1')
    webp.write('WEBPVP8X', 8, 'latin1')
    webp.writeUIntLE(1535, 24, 3)
    webp.writeUIntLE(1023, 27, 3)
    expect(imageInfo(webp)).toEqual({ type: 'webp', width: 1536, height: 1024 })
  })

  it('refuses anything else', () => {
    expect(imageInfo(Buffer.from('<html>not a picture</html>'))).toBeNull()
    expect(imageInfo(Buffer.alloc(0))).toBeNull()
  })

  it('shrinks a wide picture to the page and keeps its shape', () => {
    expect(fitWidth({ width: 1536, height: 1024 }, 600)).toEqual({ width: 600, height: 400 })
    expect(fitWidth({ width: 300, height: 200 }, 600)).toEqual({ width: 300, height: 200 })
  })
})

// ------------------------------------------------------------------- Markdown

describe('image Markdown', () => {
  it('writes an image that cannot break its brackets or the spins', () => {
    expect(cleanAlt('a [big] {cup|mug}\nof tea')).toBe('a big cup mug of tea')
    expect(imageMarkdown('Tea', 'file:///C:/My Pictures/tea (1).jpg')).toBe(
      '![Tea](file:///C:/My%20Pictures/tea%20%281%29.jpg)'
    )
  })

  it('puts the picture in its own paragraph after the cursor line', () => {
    const text = 'First paragraph here.\n\nSecond one.'
    const r = insertBlock(text, 5, '![a](x.jpg)')
    expect(r.text).toBe('First paragraph here.\n\n![a](x.jpg)\n\nSecond one.')
    expect(r.text.slice(r.from, r.to)).toBe('![a](x.jpg)')
    // at the end of the text, and on an empty line
    expect(insertBlock('Only line', 9, 'B').text).toBe('Only line\n\nB\n')
    expect(insertBlock('A\n\n\n\nB', 3, 'X').text).toBe('A\n\nX\n\nB')
    expect(insertBlock('', 0, 'X').text).toBe('X\n')
  })

  it('never lands inside a spin group that spans lines', () => {
    const text = 'Start {one\nline|two} end.\n\nNext.'
    const r = insertBlock(text, 3, 'IMG')
    expect(r.text).toBe('Start {one\nline|two}\n\nIMG\n\n end.\n\nNext.')
  })

  it('finds and changes image addresses', () => {
    const text = '![a](one.jpg) and ![b](two.png) and ![c](one.jpg)'
    expect(imageSources(text)).toEqual(['one.jpg', 'two.png'])
    expect(replaceImageSources(text, new Map([['one.jpg', 'x/1.jpg']]))).toBe(
      '![a](x/1.jpg) and ![b](two.png) and ![c](x/1.jpg)'
    )
  })

  it('keeps pictures on this computer and next to the file, drops other schemes', () => {
    expect(safeImageSrc('file:///C:/a.jpg')).toBe('file:///C:/a.jpg')
    expect(safeImageSrc('tea-images/a.jpg')).toBe('tea-images/a.jpg')
    expect(safeImageSrc('javascript:alert(1)')).toBeUndefined()
    expect(safeImageSrc('data:image/png;base64,xx')).toBeUndefined()
    expect(safeImageSrc('//evil.example/a.jpg')).toBeUndefined()
    const blocks = parseDocument('![Tea](file:///C:/a.jpg)')
    expect(blocks[0]).toMatchObject({ type: 'paragraph' })
  })
})

describe('what the picture is about', () => {
  const ARTICLE = `# Brew Herbal Tea\n\n## Pick your herbs\n\nChamomile and {mint|peppermint} make a calm, fresh cup that suits the evening well.\n\n![x](y.jpg)\n\nLast part.`

  it('takes the paragraph at the cursor, the title and the section heading', () => {
    const at = ARTICLE.indexOf('Chamomile') + 3
    const c = imageContext(ARTICLE, { from: at, to: at })
    expect(c.title).toBe('Brew Herbal Tea')
    expect(c.passage).toContain('Chamomile and mint make')
    expect(c.query).toBe('Pick your herbs')
  })

  it('prefers a short selection, then the main keyword', () => {
    const at = ARTICLE.indexOf('Chamomile')
    expect(imageContext(ARTICLE, { from: at, to: at + 9 }).query).toBe('Chamomile')
    expect(imageContext(ARTICLE, { from: 0, to: 0 }, { keyword: 'herbal tea' }).query).toBe(
      'herbal tea'
    )
    expect(searchWords('**Best** teas: a [guide](x) for 2026!')).toBe('Best teas a guide for')
  })
})

describe('spinning leaves addresses alone', () => {
  const text =
    'A photo here: ![a photo](https://images.example/photo-of-tea.jpg) and [tea](https://x.example/tea)'

  it('finds link and image targets', () => {
    const ranges = addressRanges(text)
    expect(ranges.map(([a, b]) => text.slice(a, b))).toContain(
      'https://images.example/photo-of-tea.jpg'
    )
  })

  it('Fast spin does not highlight words in an address', () => {
    const found = scanSpinnable(text, (w) => ['photo', 'tea'].includes(w)).map((r) =>
      text.slice(r.start, r.end)
    )
    // "photo" in the text and the alt text, "tea" as link text; never inside the addresses
    expect(found).toEqual(['photo', 'photo', 'tea'])
  })

  it('Apply tokens does not change an address', () => {
    const m = new TokenMatcher([{ phrase: 'photo', alternatives: ['picture'] }])
    const out = m.apply(text).text
    expect(out).toContain('(https://images.example/photo-of-tea.jpg)')
    expect(out).toContain('A {photo|picture} here')
  })
})

// --------------------------------------------------------------------- AI pictures

describe('AI picture requests and replies', () => {
  it('asks OpenAI for a JPEG of the chosen shape', () => {
    expect(
      openAiImageRequest({ model: 'gpt-image-1', prompt: 'p', aspect: 'landscape', quality: 'low' })
    ).toMatchObject({ size: '1536x1024', quality: 'low', output_format: 'jpeg', n: 1 })
    expect(geminiImageRequest({ prompt: 'p', aspect: 'portrait' })).toMatchObject({
      generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '2:3' } }
    })
  })

  it('prices known models, and unknown ones like the dearest of their company', () => {
    expect(imagePrice('openai', 'gpt-image-1', 'medium', 'square')).toBe(0.042)
    expect(imagePrice('openai', 'gpt-image-1', 'medium', 'landscape')).toBe(0.063)
    expect(imagePrice('openai', 'gpt-image-9', 'high', 'landscape')).toBe(0.25)
    expect(imagePrice('google', 'gemini-2.5-flash-image', 'low', 'portrait')).toBe(0.039)
  })

  it('reads the picture out of each reply', () => {
    expect(parseOpenAiImage({ data: [{ b64_json: LONG_B64 }] })).toEqual({
      ok: true,
      base64: LONG_B64
    })
    expect(parseOpenAiImage({ data: [] })).toMatchObject({ ok: false, refused: false })
    const gemini = {
      candidates: [
        {
          content: {
            parts: [
              { text: 'Here it is' },
              { inlineData: { mimeType: 'image/png', data: LONG_B64 } }
            ]
          }
        }
      ]
    }
    expect(parseGeminiImage(gemini)).toEqual({ ok: true, base64: LONG_B64 })
  })

  it('says when Google refused', () => {
    expect(parseGeminiImage({ promptFeedback: { blockReason: 'SAFETY' } })).toMatchObject({
      ok: false,
      refused: true
    })
    const r = parseGeminiImage({
      candidates: [
        { finishReason: 'IMAGE_SAFETY', content: { parts: [{ text: 'I cannot make that.' }] } }
      ]
    })
    expect(r).toMatchObject({ ok: false, refused: true })
    if (!r.ok) expect(r.reason).toContain('I cannot make that.')
  })

  it('asks the writing AI for a description, search words and alt text', () => {
    const spec = imagePromptPrompt({ passage: 'Tea text', keyword: 'herbal tea' })
    expect(spec.system).toMatch(/^TASK: imageprompt/)
    expect(spec.user).toContain('Main keyword: herbal tea')
    expect(
      parseImagePrompt('```json\n{"prompt":"A cup","query":"herbal tea!","alt":"A [cup]"}\n```')
    ).toEqual({ prompt: 'A cup', query: 'herbal tea', alt: 'A cup' })
    expect(() => parseImagePrompt('{"query":"x"}')).toThrow(/No picture description/)
  })
})

// ---------------------------------------------------------------- the service

const crypto: CryptoLike = {
  isAvailable: () => true,
  encrypt: (s) => Buffer.from(`enc:${s}`),
  decrypt: (b) => b.toString().replace(/^enc:/, '')
}

interface Call {
  url: string
  init: RequestInit
}

function setup(
  reply: (url: string, init: RequestInit) => Response | Promise<Response>,
  opts: {
    keys?: Partial<Record<'unsplash' | 'pexels' | 'openai' | 'google', string>>
    limit?: number
  } = {}
) {
  const dir = tempDir()
  const settings = new Map<string, string>()
  if (opts.limit !== undefined)
    settings.set('ai_settings', JSON.stringify({ monthlyLimitUsd: opts.limit }))
  const usage: AiUsageEvent[] = []
  const store = {
    getSetting: (k: string) => settings.get(k),
    setSetting: (k: string, v: string) => void settings.set(k, v),
    recordAiUsage: (e: AiUsageEvent) => void usage.push(e),
    aiSpendSince: () => usage.reduce((a, e) => a + e.costUsd, 0)
  }
  const vault = (name: string): KeyVault => {
    const v = new KeyVault(join(dir, `${name}.bin`), crypto, {})
    const k = opts.keys?.[name as keyof typeof opts.keys]
    if (k) v.save(k)
    return v
  }
  const calls: Call[] = []
  const fetchFn: FetchLike = async (url, init) => {
    calls.push({ url, init })
    return reply(url, init)
  }
  const svc = new ImageService({
    store,
    stockVaults: { unsplash: vault('unsplash'), pexels: vault('pexels') },
    aiVaults: {
      anthropic: vault('anthropic'),
      openai: vault('openai'),
      google: vault('google')
    },
    folder: join(dir, 'Images'),
    fetch: fetchFn
  })
  return { svc, calls, usage, store, dir }
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })

const failure = async (p: Promise<unknown>): Promise<AiError> => {
  try {
    await p
  } catch (e) {
    if (e instanceof AiError) return e
    throw e
  }
  throw new Error('expected an AiError')
}

describe('image service: photo sites', () => {
  it('searches Unsplash with the key and the options', async () => {
    const { svc, calls } = setup(() => json(UNSPLASH_REPLY), {
      keys: { unsplash: 'unsplash-key-1234' }
    })
    const r = await svc.search('unsplash', ' herbal tea ', 2, 'square')
    expect(r.photos).toHaveLength(1)
    const u = new URL(calls[0]!.url)
    expect(u.origin + u.pathname).toBe('https://api.unsplash.com/search/photos')
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      query: 'herbal tea',
      page: '2',
      orientation: 'squarish',
      content_filter: 'high'
    })
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(
      'Client-ID unsplash-key-1234'
    )
  })

  it('searches Pexels with its own header', async () => {
    const { svc, calls } = setup(() => json(PEXELS_REPLY), { keys: { pexels: 'pexels-key-12345' } })
    await svc.search('pexels', 'tea', 1, 'any')
    expect(calls[0]!.url).toMatch(/^https:\/\/api\.pexels\.com\/v1\/search\?/)
    expect(calls[0]!.url).not.toContain('orientation')
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(
      'pexels-key-12345'
    )
  })

  it('explains a missing key, a refused key and a used-up allowance', async () => {
    const none = setup(() => json({}))
    expect((await failure(none.svc.search('pexels', 'tea', 1, 'any'))).code).toBe('no-key')
    const bad = setup(() => json({ errors: ['OAuth error: The access token is invalid'] }, 401), {
      keys: { unsplash: 'unsplash-key-1234' }
    })
    const e = await failure(bad.svc.search('unsplash', 'tea', 1, 'any'))
    expect(e.code).toBe('auth')
    expect(e.message).toContain('access token is invalid')
    const limited = setup(() => new Response('Rate Limit Exceeded', { status: 403 }), {
      keys: { unsplash: 'unsplash-key-1234' }
    })
    expect((await failure(limited.svc.search('unsplash', 'tea', 1, 'any'))).code).toBe('rate-limit')
  })

  it('tests a key and reports the searches left', async () => {
    const { svc } = setup(() => json(UNSPLASH_REPLY, 200, { 'x-ratelimit-remaining': '48' }), {
      keys: { unsplash: 'unsplash-key-1234' }
    })
    expect(await svc.testKey('unsplash')).toBe(
      'It works. Unsplash allows 48 more searches this hour.'
    )
  })

  it('reports a used photo to Unsplash, but only to its own API', async () => {
    const { svc, calls } = setup(() => json({}), { keys: { unsplash: 'unsplash-key-1234' } })
    await svc.used('unsplash', 'https://api.unsplash.com/photos/abc/download?ixid=1')
    await svc.used('unsplash', 'https://evil.example/steal')
    await svc.used('pexels', 'https://api.unsplash.com/photos/abc/download')
    expect(calls.map((c) => c.url)).toEqual(['https://api.unsplash.com/photos/abc/download?ixid=1'])
  })
})

describe('image service: AI pictures', () => {
  it('makes a picture with OpenAI, records the cost, and saves it only when inserted', async () => {
    const { svc, calls, usage, dir } = setup(() => json({ data: [{ b64_json: BIG_PNG_B64 }] }), {
      keys: { openai: 'sk-openai-key-1234' }
    })
    const img = await svc.generate({ prompt: 'A cup of tea', aspect: 'landscape', projectId: 3 })
    expect(img).toMatchObject({
      provider: 'openai',
      model: 'gpt-image-1',
      width: 1,
      height: 1,
      costUsd: 0.063
    })
    expect(img.dataUrl).toMatch(/^data:image\/png;base64,/)
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/images/generations')
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
      prompt: 'A cup of tea',
      size: '1536x1024'
    })
    expect(usage).toEqual([
      expect.objectContaining({ projectId: 3, task: 'image', model: 'gpt-image-1', costUsd: 0.063 })
    ])
    expect(existsSync(join(dir, 'Images'))).toBe(false)
    const saved = await svc.save(img.id, 'A cup of tea on a table')
    expect(saved.path).toMatch(/a-cup-of-tea-on-a-table-\d{8}-\d{4}\.png$/)
    expect(saved.src).toBe(pathToFileURL(saved.path).href)
    expect(readFileSync(saved.path).subarray(0, 4).toString('latin1')).toBe('\x89PNG')
    await expect(svc.save(img.id, 'again')).rejects.toThrow(/no longer available/)
  })

  it('uses Google when chosen, with its key header and model', async () => {
    const { svc, calls, store } = setup(
      () =>
        json({
          candidates: [
            { content: { parts: [{ inlineData: { mimeType: 'image/png', data: BIG_PNG_B64 } }] } }
          ]
        }),
      { keys: { google: 'AIza-google-key-1234' } }
    )
    saveImageSettings(store, { aiProvider: 'google' })
    const img = await svc.generate({ prompt: 'Tea', aspect: 'square', projectId: 0 })
    expect(img.provider).toBe('google')
    expect(calls[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent'
    )
    expect((calls[0]!.init.headers as Record<string, string>)['x-goog-api-key']).toBe(
      'AIza-google-key-1234'
    )
  })

  it('does not charge for a refusal, and says so', async () => {
    const { svc, store, usage } = setup(() => json({ promptFeedback: { blockReason: 'SAFETY' } }), {
      keys: { google: 'AIza-google-key-1234' }
    })
    saveImageSettings(store, { aiProvider: 'google' })
    const e = await failure(svc.generate({ prompt: 'x', aspect: 'square', projectId: 0 }))
    expect(e.code).toBe('refused')
    expect(usage).toEqual([])
  })

  it('stops before the monthly limit, and needs a key', async () => {
    const limited = setup(() => json({}), { keys: { openai: 'sk-openai-key-1234' }, limit: 0.05 })
    const e = await failure(
      limited.svc.generate({ prompt: 'x', aspect: 'landscape', projectId: 0 })
    )
    expect(e.code).toBe('spend-limit')
    expect(limited.calls).toHaveLength(0)
    const nokey = setup(() => json({}))
    expect(
      (await failure(nokey.svc.generate({ prompt: 'x', aspect: 'square', projectId: 0 }))).code
    ).toBe('no-key')
  })

  it('turns an OpenAI error into a message about the key or the bill', async () => {
    const { svc } = setup(() => json({ error: { message: 'Incorrect API key provided' } }, 401), {
      keys: { openai: 'sk-openai-key-1234' }
    })
    expect(
      (await failure(svc.generate({ prompt: 'x', aspect: 'square', projectId: 0 }))).code
    ).toBe('auth')
  })

  it('keeps settings valid', () => {
    const { store } = setup(() => json({}))
    expect(
      saveImageSettings(store, { quality: 'ultra', openaiModel: 'bad id!', aspect: 'square' })
    ).toMatchObject({
      quality: 'medium',
      openaiModel: 'gpt-image-1',
      aspect: 'square'
    })
    expect(loadImageSettings(store).aspect).toBe('square')
  })

  it('names files from the alt text', () => {
    expect(pictureFileName('Crème brûlée & tea!', 'jpg', new Date(2026, 11, 7, 9, 5))).toBe(
      'creme-brulee-tea-20261207-0905.jpg'
    )
    expect(pictureFileName('', 'png', new Date(2026, 0, 1, 0, 0))).toBe('picture-20260101-0000.png')
  })
})

describe('image service: fetching pictures for an export', () => {
  it('reads pictures from this computer and the web, and nothing else', async () => {
    const { svc, dir } = setup((url) =>
      url.endsWith('.png') ? new Response(PNG) : new Response('<html>', { status: 200 })
    )
    const file = join(dir, 'tea.png')
    writeFileSync(file, PNG)
    expect((await svc.load(pathToFileURL(file).href))?.info.type).toBe('png')
    expect((await svc.load('https://x.example/a.png'))?.info.width).toBe(1)
    expect(await svc.load('https://x.example/page')).toBeNull()
    expect(await svc.load('file:///no/such/file.png')).toBeNull()
    expect(await svc.load('tea.png')).toBeNull()
  })
})

// --------------------------------------------------------------------- exports

describe('exports with pictures', () => {
  it('puts pictures inside a Word file, and leaves a note for missing ones', async () => {
    const text =
      '# Tea\n\n![A cup of tea](https://x.example/tea.png)\n*Photo by Sam on Pexels*\n\n![Gone](https://x.example/gone.png)'
    const buf = (await buildExport(
      { format: 'docx', name: 'tea', title: 'Tea', text },
      {
        loadImage: async (src) =>
          src.endsWith('tea.png')
            ? { data: PNG, info: { type: 'png', width: 1200, height: 800 } }
            : null
      }
    )) as Buffer
    const path = join(tempDir(), 'tea.docx')
    writeFileSync(path, buf)
    const { value: html } = await mammoth.convertToHtml({ path })
    expect(html).toMatch(/<img [^>]*src="data:image\/png;base64,/)
    expect(html).toContain('alt="A cup of tea"')
    expect(html).toContain('Photo by Sam on Pexels')
    expect(html).toContain('[Image: Gone]')
  })

  it('copies pictures from this computer next to a web page export', async () => {
    const dir = tempDir()
    const pic = join(dir, 'my pic.png')
    writeFileSync(pic, PNG)
    const src = pathToFileURL(pic).href
    const out = join(dir, 'out', 'tea.html')
    const text = `![a](${src})\n\n![b](https://x.example/b.jpg)\n\n![c](file:///missing/x.png)`
    const done = await copyLocalImages(text, out)
    expect(done).toContain('![a](tea-images/my%20pic.png)')
    expect(done).toContain('![b](https://x.example/b.jpg)')
    expect(done).toContain('![c](file:///missing/x.png)')
    expect(existsSync(join(dir, 'out', 'tea-images', 'my pic.png'))).toBe(true)
  })
})
