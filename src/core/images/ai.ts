/**
 * Pictures made by AI: OpenAI's image models and Google's Gemini image models, with the user's
 * own keys (the same ones the writing features use). Claude does not make pictures.
 *
 * Prices are US dollars per picture as of IMAGE_PRICES_AS_OF. They change: check the providers'
 * pricing pages and update here. A model id the list does not know is priced like the dearest
 * known model of its company, so an estimate is never too low.
 */
export const IMAGE_PRICES_AS_OF = '2026-12-07'

export type ImageAiProvider = 'openai' | 'google'
export const IMAGE_AI_PROVIDERS: readonly ImageAiProvider[] = ['openai', 'google']

export const ASPECTS = ['landscape', 'square', 'portrait'] as const
export type Aspect = (typeof ASPECTS)[number]

export const IMAGE_QUALITIES = ['low', 'medium', 'high'] as const
export type ImageQuality = (typeof IMAGE_QUALITIES)[number]

export interface ImageModel {
  id: string
  provider: ImageAiProvider
  label: string
  /** dollars per picture by quality, for [square, landscape or portrait] */
  price: Record<ImageQuality, [number, number]>
}

const flat = (usd: number): Record<ImageQuality, [number, number]> => ({
  low: [usd, usd],
  medium: [usd, usd],
  high: [usd, usd]
})

export const IMAGE_MODELS: readonly ImageModel[] = [
  {
    id: 'gpt-image-1',
    provider: 'openai',
    label: 'GPT Image 1',
    price: { low: [0.011, 0.016], medium: [0.042, 0.063], high: [0.167, 0.25] }
  },
  {
    id: 'gpt-image-1-mini',
    provider: 'openai',
    label: 'GPT Image 1 mini (cheaper)',
    price: { low: [0.005, 0.006], medium: [0.011, 0.015], high: [0.036, 0.052] }
  },
  {
    id: 'gemini-2.5-flash-image',
    provider: 'google',
    label: 'Gemini 2.5 Flash Image',
    price: flat(0.039)
  }
]

export const DEFAULT_IMAGE_MODEL: Record<ImageAiProvider, string> = {
  openai: 'gpt-image-1',
  google: 'gemini-2.5-flash-image'
}

/** a model id as the services write them: letters, digits, dots, dashes and underscores */
export const isImageModelId = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z0-9][a-z0-9._-]{1,79}$/i.test(v)

/** What one picture costs, in dollars (an estimate for models the list does not know). */
export function imagePrice(
  provider: ImageAiProvider,
  model: string,
  quality: ImageQuality,
  aspect: Aspect
): number {
  const i = aspect === 'square' ? 0 : 1
  const known = IMAGE_MODELS.find((m) => m.id === model && m.provider === provider)
  if (known) return known.price[quality][i]
  return Math.max(
    ...IMAGE_MODELS.filter((m) => m.provider === provider).map((m) => m.price[quality][i])
  )
}

const OPENAI_SIZE: Record<Aspect, string> = {
  landscape: '1536x1024',
  square: '1024x1024',
  portrait: '1024x1536'
}
const GEMINI_RATIO: Record<Aspect, string> = { landscape: '3:2', square: '1:1', portrait: '2:3' }

/** POST {base}/images/generations */
export function openAiImageRequest(input: {
  model: string
  prompt: string
  aspect: Aspect
  quality: ImageQuality
}): Record<string, unknown> {
  return {
    model: input.model,
    prompt: input.prompt,
    n: 1,
    size: OPENAI_SIZE[input.aspect],
    quality: input.quality,
    // a JPEG is a tenth of the size of the PNG and looks the same in an article
    output_format: 'jpeg',
    output_compression: 90
  }
}

/** POST {base}/models/{model}:generateContent */
export function geminiImageRequest(input: {
  prompt: string
  aspect: Aspect
}): Record<string, unknown> {
  return {
    contents: [{ role: 'user', parts: [{ text: input.prompt }] }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: GEMINI_RATIO[input.aspect] }
    }
  }
}

/** A picture, or why there is none (the service refused, or sent nothing usable). */
export type ImageReply =
  { ok: true; base64: string } | { ok: false; refused: boolean; reason: string }

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

export function parseOpenAiImage(body: unknown): ImageReply {
  const data = isObj(body) && Array.isArray(body.data) ? body.data[0] : undefined
  const b64 = isObj(data) && typeof data.b64_json === 'string' ? data.b64_json.trim() : ''
  if (b64.length > 100 && BASE64.test(b64)) return { ok: true, base64: b64 }
  return { ok: false, refused: false, reason: 'OpenAI sent no picture.' }
}

export function parseGeminiImage(body: unknown): ImageReply {
  if (!isObj(body)) return { ok: false, refused: false, reason: 'Google sent no picture.' }
  const feedback = isObj(body.promptFeedback) ? body.promptFeedback : {}
  if (typeof feedback.blockReason === 'string')
    return {
      ok: false,
      refused: true,
      reason: `Google declined the request (${feedback.blockReason.toLowerCase().replace(/_/g, ' ')}). Try different wording.`
    }
  const cand = Array.isArray(body.candidates) ? body.candidates[0] : undefined
  const parts =
    isObj(cand) && isObj(cand.content) && Array.isArray(cand.content.parts)
      ? cand.content.parts
      : []
  let said = ''
  for (const p of parts) {
    if (!isObj(p)) continue
    // the REST API writes inlineData; some versions use inline_data
    const inline = isObj(p.inlineData) ? p.inlineData : isObj(p.inline_data) ? p.inline_data : null
    const mime = inline ? String(inline.mimeType ?? inline.mime_type ?? '') : ''
    const data = inline && typeof inline.data === 'string' ? inline.data.trim() : ''
    if (mime.startsWith('image/') && data.length > 100 && BASE64.test(data))
      return { ok: true, base64: data }
    if (typeof p.text === 'string') said += p.text
  }
  const finish = isObj(cand) && typeof cand.finishReason === 'string' ? cand.finishReason : ''
  const refused = /SAFETY|PROHIBITED|BLOCK|RECITATION|IMAGE_OTHER/i.test(finish)
  const why = said.trim().slice(0, 200)
  return {
    ok: false,
    refused,
    reason: refused
      ? `Google declined to make this picture${why ? `: ${why}` : '.'} Try different wording.`
      : `Google sent no picture${why ? `: ${why}` : '.'}`
  }
}
