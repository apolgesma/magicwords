import { ASPECTS } from '../core/images/ai'
import { ORIENTATIONS, STOCK_PROVIDERS, type StockProvider } from '../core/images/stock'
import type { MagicWordsApi } from '../shared/api'
import { coded } from './aiIpc'
import type { AiService } from './ai/service'
import type { ImageService } from './images/service'
import { int, obj, oneOf, str } from './validate'

type ImagesKey =
  | 'imagesStatus'
  | 'imagesSaveSettings'
  | 'imagesSaveKey'
  | 'imagesClearKey'
  | 'imagesTestKey'
  | 'imagesSearch'
  | 'imagesUsed'
  | 'imagesSuggest'
  | 'imagesEstimate'
  | 'imagesGenerate'
  | 'imagesSave'

export type ImagesHandlers = {
  [K in ImagesKey]: (...args: unknown[]) => Promise<Awaited<ReturnType<MagicWordsApi[K]>>>
}

const stock = (v: unknown): StockProvider => oneOf(v, 'provider', STOCK_PROVIDERS)

const requestId = (v: unknown): string => {
  const s = str(v, 'requestId', 80)
  if (!s) throw new Error('requestId is required')
  return s
}

/**
 * The page's door to pictures. Jobs that reach a service run through the AI service's job
 * list, so the same Cancel works for them as for the writing features.
 */
export function imagesHandlers(images: ImageService, ai: AiService): ImagesHandlers {
  return {
    imagesStatus: async () => images.status(),
    imagesSaveSettings: async (patch) => images.saveSettings(obj(patch, 'settings')),

    imagesSaveKey: async (p, key, sessionOnly) =>
      coded(
        (async () => {
          const vault = images.vaults[stock(p)]
          const k = str(key, 'key', 500)
          if (sessionOnly === true) vault.useForSession(k)
          else vault.save(k)
          return vault.status()
        })()
      ),
    imagesClearKey: async (p) => {
      const vault = images.vaults[stock(p)]
      vault.clear()
      return vault.status()
    },
    imagesTestKey: async (p, id) =>
      coded(ai.run(requestId(id), 0, (opts) => images.testKey(stock(p), opts.signal))),

    imagesSearch: async (req) => {
      const o = obj(req, 'request')
      const provider = stock(o.provider)
      const query = str(o.query, 'query', 200)
      const page = int(o.page ?? 1, 'page', 1, 1000)
      const orientation = oneOf(o.orientation ?? 'any', 'orientation', ORIENTATIONS)
      return coded(
        ai.run(requestId(o.requestId), 0, (opts) =>
          images.search(provider, query, page, orientation, opts.signal)
        )
      )
    },
    imagesUsed: async (p, downloadLocation) =>
      images.used(stock(p), str(downloadLocation, 'downloadLocation', 2000)),

    imagesSuggest: async (req) => {
      const o = obj(req, 'request')
      const passage = str(o.passage, 'passage', 20_000)
      if (!passage.trim()) throw new Error('There is no text to base a picture on.')
      const input = {
        passage,
        title: o.title === undefined ? undefined : str(o.title, 'title', 300),
        keyword: o.keyword === undefined ? undefined : str(o.keyword, 'keyword', 200)
      }
      return coded(
        ai.run(requestId(o.requestId), int(o.projectId ?? 0, 'projectId', 0), (opts) =>
          ai.tasks.imagePrompt(input, opts)
        )
      )
    },
    imagesEstimate: async (aspect) =>
      images.estimate(aspect === undefined ? undefined : oneOf(aspect, 'aspect', ASPECTS)),
    imagesGenerate: async (req) => {
      const o = obj(req, 'request')
      const prompt = str(o.prompt, 'prompt', 4000)
      const aspect = oneOf(o.aspect, 'aspect', ASPECTS)
      const projectId = int(o.projectId ?? 0, 'projectId', 0)
      return coded(
        ai.run(requestId(o.requestId), projectId, (opts) =>
          images.generate({ prompt, aspect, projectId, signal: opts.signal })
        )
      )
    },
    imagesSave: async (id, alt) => images.save(str(id, 'id', 80), str(alt, 'alt', 400))
  }
}
