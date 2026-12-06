import {
  DETECT_PROVIDERS,
  PLAGIARISM_PROVIDERS,
  type DetectProvider,
  type PlagiarismProvider
} from '../../core/checks/types'

export const ORIGINALITY_MODELS = ['model-5.0', 'model-5.0-max', 'multilang'] as const
export type OriginalityModel = (typeof ORIGINALITY_MODELS)[number]

export interface ChecksSettings {
  plagiarismProvider: PlagiarismProvider
  detectProvider: DetectProvider
  /** Copyscape needs a username as well as the key; it is not secret */
  copyscapeUsername: string
  /** Copyscape test mode: free, but checks a sample page instead of the article */
  copyscapeTestMode: boolean
  /** Copyscape refuses to spend more than this on one check (dollars, 0 = no limit) */
  maxSpendUsd: number
  originalityModel: OriginalityModel
}

export const DEFAULT_CHECKS_SETTINGS: ChecksSettings = {
  plagiarismProvider: 'copyscape',
  detectProvider: 'originality',
  copyscapeUsername: '',
  copyscapeTestMode: false,
  maxSpendUsd: 0.5,
  originalityModel: 'model-5.0'
}

interface Store {
  getSetting(key: string): string | undefined
  setSetting(key: string, value: string): void
}

const KEY = 'checks_settings'

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback

const spend = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1000
    ? v === 0
      ? 0
      : Math.max(0.01, Math.round(v * 100) / 100)
    : fallback

function merge(base: ChecksSettings, o: Record<string, unknown>): ChecksSettings {
  return {
    plagiarismProvider: pick(o.plagiarismProvider, PLAGIARISM_PROVIDERS, base.plagiarismProvider),
    detectProvider: pick(o.detectProvider, DETECT_PROVIDERS, base.detectProvider),
    copyscapeUsername:
      typeof o.copyscapeUsername === 'string'
        ? o.copyscapeUsername.trim().slice(0, 100)
        : base.copyscapeUsername,
    copyscapeTestMode:
      typeof o.copyscapeTestMode === 'boolean' ? o.copyscapeTestMode : base.copyscapeTestMode,
    maxSpendUsd: spend(o.maxSpendUsd, base.maxSpendUsd),
    originalityModel: pick(o.originalityModel, ORIGINALITY_MODELS, base.originalityModel)
  }
}

export function loadChecksSettings(store: Store): ChecksSettings {
  try {
    return merge(DEFAULT_CHECKS_SETTINGS, JSON.parse(store.getSetting(KEY) ?? '{}'))
  } catch {
    return { ...DEFAULT_CHECKS_SETTINGS }
  }
}

/** Validates a partial update from the page and saves the result; invalid fields are ignored. */
export function saveChecksSettings(store: Store, patch: unknown): ChecksSettings {
  const o = typeof patch === 'object' && patch !== null ? (patch as Record<string, unknown>) : {}
  const next = merge(loadChecksSettings(store), o)
  store.setSetting(KEY, JSON.stringify(next))
  return next
}
