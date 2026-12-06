/**
 * Free stock photos from Unsplash and Pexels: the replies of their search APIs, read strictly,
 * and the credit line each photo needs.
 *
 * Both services ask apps to credit the photographer and the site with links. Unsplash also asks
 * apps to show its own image URLs (hotlinking) rather than copies, to add utm parameters to links
 * back to it, and to report each photo that is used (`downloadLocation`).
 */

export const STOCK_PROVIDERS = ['unsplash', 'pexels'] as const
export type StockProvider = (typeof STOCK_PROVIDERS)[number]

export const STOCK_NAMES: Record<StockProvider, string> = {
  unsplash: 'Unsplash',
  pexels: 'Pexels'
}

export const ORIENTATIONS = ['any', 'landscape', 'portrait', 'square'] as const
export type Orientation = (typeof ORIENTATIONS)[number]

/** the name Unsplash asks apps to send in the utm_source of links back to it */
export const UTM_SOURCE = 'magicwords'

export interface StockPhoto {
  provider: StockProvider
  id: string
  width: number
  height: number
  /** the service's own description, used as the starting alt text */
  alt: string
  /** small, for the results grid */
  thumbUrl: string
  /** the size that goes into the article (about 1000 to 2000 pixels wide) */
  url: string
  /** the photo's page on the site */
  pageUrl: string
  photographer: string
  photographerUrl: string
  /** Unsplash only: the address to call when the photo is used */
  downloadLocation?: string
}

export interface StockPage {
  photos: StockPhoto[]
  total: number
  page: number
  totalPages: number
}

export class StockParseError extends Error {}

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown, max = 500): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''
const num = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0
/** an https address, or '' (http only for the self-test's local stand-in) */
const httpsUrl = (v: unknown): string => {
  const s = typeof v === 'string' ? v.trim() : ''
  if (
    !/^https:\/\/[^\s"<>()]+$/i.test(s) &&
    !/^http:\/\/(127\.0\.0\.1|localhost)[:/][^\s"<>()]*$/i.test(s)
  )
    return ''
  return s
}

/** Add Unsplash's referral parameters to a link back to it. */
export function withUtm(url: string): string {
  if (!url) return url
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}utm_source=${UTM_SOURCE}&utm_medium=referral`
}

const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** GET /search/photos */
export function parseUnsplashSearch(body: unknown, page: number): StockPage {
  if (!isObj(body) || !Array.isArray(body.results))
    throw new StockParseError('Unsplash sent a reply MagicWords could not read.')
  const photos: StockPhoto[] = []
  for (const r of body.results) {
    if (!isObj(r) || !isObj(r.urls) || !isObj(r.links) || !isObj(r.user)) continue
    const user = r.user
    const userLinks = isObj(user.links) ? user.links : {}
    const url = httpsUrl(r.urls.regular)
    const thumbUrl = httpsUrl(r.urls.small) || httpsUrl(r.urls.thumb) || url
    const id = text(r.id, 100)
    if (!id || !url) continue
    photos.push({
      provider: 'unsplash',
      id,
      width: num(r.width),
      height: num(r.height),
      alt: capitalise(text(r.alt_description, 300) || text(r.description, 300)),
      thumbUrl,
      url,
      pageUrl: withUtm(httpsUrl(r.links.html)),
      photographer: text(user.name, 120) || text(user.username, 120) || 'Unknown',
      photographerUrl: withUtm(httpsUrl(userLinks.html)),
      downloadLocation: httpsUrl(r.links.download_location) || undefined
    })
  }
  return {
    photos,
    total: num(body.total),
    page,
    totalPages: num(body.total_pages)
  }
}

/** GET /v1/search */
export function parsePexelsSearch(body: unknown, page: number, perPage: number): StockPage {
  if (!isObj(body) || !Array.isArray(body.photos))
    throw new StockParseError('Pexels sent a reply MagicWords could not read.')
  const photos: StockPhoto[] = []
  for (const p of body.photos) {
    if (!isObj(p) || !isObj(p.src)) continue
    const url = httpsUrl(p.src.large2x) || httpsUrl(p.src.large) || httpsUrl(p.src.original)
    const thumbUrl = httpsUrl(p.src.medium) || httpsUrl(p.src.small) || url
    const id = typeof p.id === 'number' || typeof p.id === 'string' ? String(p.id).slice(0, 40) : ''
    if (!id || !url) continue
    photos.push({
      provider: 'pexels',
      id,
      width: num(p.width),
      height: num(p.height),
      alt: capitalise(text(p.alt, 300)),
      thumbUrl,
      url,
      pageUrl: httpsUrl(p.url),
      photographer: text(p.photographer, 120) || 'Unknown',
      photographerUrl: httpsUrl(p.photographer_url)
    })
  }
  const total = num(body.total_results)
  return {
    photos,
    total,
    page,
    totalPages: perPage > 0 ? Math.ceil(total / perPage) : 0
  }
}

const SITE: Record<StockProvider, string> = {
  unsplash: withUtm('https://unsplash.com/'),
  pexels: 'https://www.pexels.com/'
}

/** Markdown link text cannot hold square brackets or line breaks. */
const linkText = (s: string): string => s.replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim()

/** "*Photo by [Jane Doe](…) on [Unsplash](…)*", the credit both services ask for. */
export function creditLine(photo: StockPhoto): string {
  const name = linkText(photo.photographer) || 'Unknown'
  const who = photo.photographerUrl ? `[${name}](${photo.photographerUrl})` : name
  return `*Photo by ${who} on [${STOCK_NAMES[photo.provider]}](${SITE[photo.provider]})*`
}
