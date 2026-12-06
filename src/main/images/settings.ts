import {
  ASPECTS,
  DEFAULT_IMAGE_MODEL,
  IMAGE_AI_PROVIDERS,
  IMAGE_QUALITIES,
  isImageModelId,
  type Aspect,
  type ImageAiProvider,
  type ImageQuality
} from '../../core/images/ai'
import { STOCK_PROVIDERS, type StockProvider } from '../../core/images/stock'

export interface ImageSettings {
  /** the photo site searched first */
  stockProvider: StockProvider
  /** the company that makes AI pictures */
  aiProvider: ImageAiProvider
  openaiModel: string
  googleModel: string
  /** OpenAI only: low, medium or high detail (and price) */
  quality: ImageQuality
  aspect: Aspect
}

export const DEFAULT_IMAGE_SETTINGS: ImageSettings = {
  stockProvider: 'unsplash',
  aiProvider: 'openai',
  openaiModel: DEFAULT_IMAGE_MODEL.openai,
  googleModel: DEFAULT_IMAGE_MODEL.google,
  quality: 'medium',
  aspect: 'landscape'
}

interface Store {
  getSetting(key: string): string | undefined
  setSetting(key: string, value: string): void
}

const KEY = 'image_settings'

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback

function merge(base: ImageSettings, o: Record<string, unknown>): ImageSettings {
  return {
    stockProvider: pick(o.stockProvider, STOCK_PROVIDERS, base.stockProvider),
    aiProvider: pick(o.aiProvider, IMAGE_AI_PROVIDERS, base.aiProvider),
    openaiModel: isImageModelId(o.openaiModel) ? o.openaiModel : base.openaiModel,
    googleModel: isImageModelId(o.googleModel) ? o.googleModel : base.googleModel,
    quality: pick(o.quality, IMAGE_QUALITIES, base.quality),
    aspect: pick(o.aspect, ASPECTS, base.aspect)
  }
}

export function loadImageSettings(store: Store): ImageSettings {
  try {
    return merge(DEFAULT_IMAGE_SETTINGS, JSON.parse(store.getSetting(KEY) ?? '{}'))
  } catch {
    return { ...DEFAULT_IMAGE_SETTINGS }
  }
}

/** Validates a partial update from the page and saves the result; invalid fields are ignored. */
export function saveImageSettings(store: Store, patch: unknown): ImageSettings {
  const o = typeof patch === 'object' && patch !== null ? (patch as Record<string, unknown>) : {}
  const next = merge(loadImageSettings(store), o)
  store.setSetting(KEY, JSON.stringify(next))
  return next
}

/** the model chosen for a company */
export const modelFor = (s: ImageSettings, p: ImageAiProvider): string =>
  p === 'openai' ? s.openaiModel : s.googleModel
