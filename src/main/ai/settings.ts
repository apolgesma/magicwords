import {
  DEFAULT_FAST_MODEL,
  DEFAULT_QUALITY_MODEL,
  isModelId,
  type ModelId
} from '../../core/ai/models'

export interface AiSettings {
  /** used for writing and editing */
  qualityModel: ModelId
  /** used for quick, small jobs: synonyms, titles, keyword ideas */
  fastModel: ModelId
  /** stop AI calls once this much has been spent this month; 0 = no limit */
  monthlyLimitUsd: number
  /** let the API re-run a refused request on another model (where the model allows it) */
  useFallbacks: boolean
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  qualityModel: DEFAULT_QUALITY_MODEL,
  fastModel: DEFAULT_FAST_MODEL,
  monthlyLimitUsd: 5,
  useFallbacks: true
}

interface Store {
  getSetting(key: string): string | undefined
  setSetting(key: string, value: string): void
}

const KEY = 'ai_settings'

export function loadAiSettings(store: Store): AiSettings {
  try {
    const o = JSON.parse(store.getSetting(KEY) ?? '{}') as Record<string, unknown>
    return {
      qualityModel: isModelId(o.qualityModel) ? o.qualityModel : DEFAULT_AI_SETTINGS.qualityModel,
      fastModel: isModelId(o.fastModel) ? o.fastModel : DEFAULT_AI_SETTINGS.fastModel,
      monthlyLimitUsd:
        typeof o.monthlyLimitUsd === 'number' && o.monthlyLimitUsd >= 0 && o.monthlyLimitUsd < 1e6
          ? o.monthlyLimitUsd
          : DEFAULT_AI_SETTINGS.monthlyLimitUsd,
      useFallbacks:
        typeof o.useFallbacks === 'boolean' ? o.useFallbacks : DEFAULT_AI_SETTINGS.useFallbacks
    }
  } catch {
    return { ...DEFAULT_AI_SETTINGS }
  }
}

/**
 * Round to a hundredth of a cent, but never to zero: 0 means "no limit", so a tiny positive
 * limit must stay a limit instead of silently switching the protection off.
 */
export function roundLimit(usd: number): number {
  if (usd <= 0) return 0
  return Math.max(0.0001, Math.round(usd * 10000) / 10000)
}

/** Validates a partial update from the page and saves the result. Unknown or invalid fields are ignored. */
export function saveAiSettings(store: Store, patch: unknown): AiSettings {
  const current = loadAiSettings(store)
  const o = typeof patch === 'object' && patch !== null ? (patch as Record<string, unknown>) : {}
  const next: AiSettings = {
    qualityModel: isModelId(o.qualityModel) ? o.qualityModel : current.qualityModel,
    fastModel: isModelId(o.fastModel) ? o.fastModel : current.fastModel,
    monthlyLimitUsd:
      typeof o.monthlyLimitUsd === 'number' &&
      Number.isFinite(o.monthlyLimitUsd) &&
      o.monthlyLimitUsd >= 0 &&
      o.monthlyLimitUsd < 1e6
        ? roundLimit(o.monthlyLimitUsd)
        : current.monthlyLimitUsd,
    useFallbacks: typeof o.useFallbacks === 'boolean' ? o.useFallbacks : current.useFallbacks
  }
  store.setSetting(KEY, JSON.stringify(next))
  return next
}
