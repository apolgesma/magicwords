/**
 * AI models offered in MagicWords (Anthropic Claude, OpenAI GPT and Google Gemini), with their
 * prices. Used to show cost estimates before a run and to track what was actually spent.
 *
 * Prices are US dollars per million tokens on each company's standard (non-batch) API tier as of
 * PRICES_AS_OF. They change: check the pricing pages in PROVIDERS and update here.
 */
export const PRICES_AS_OF = '2026-12-06'

export type AiProvider = 'anthropic' | 'openai' | 'google'

export const AI_PROVIDERS: readonly AiProvider[] = ['anthropic', 'openai', 'google']

export interface ProviderInfo {
  id: AiProvider
  /** the company, as shown in messages ("Anthropic rejected your API key") */
  name: string
  /** the model family, as shown in headings ("Claude") */
  family: string
  keyUrl: string
  keySite: string
  pricingUrl: string
  /** environment variable that supplies a key when none was saved */
  envVar: string
  placeholder: string
  /** the cheapest model, used to test a key */
  testModel: string
}

export const PROVIDERS: Record<AiProvider, ProviderInfo> = {
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic',
    family: 'Claude',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    keySite: 'console.anthropic.com',
    pricingUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
    envVar: 'ANTHROPIC_API_KEY',
    placeholder: 'sk-ant-…',
    testModel: 'claude-haiku-5-5'
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    family: 'ChatGPT',
    keyUrl: 'https://platform.openai.com/api-keys',
    keySite: 'platform.openai.com',
    pricingUrl: 'https://developers.openai.com/api/docs/pricing',
    envVar: 'OPENAI_API_KEY',
    placeholder: 'sk-…',
    testModel: 'gpt-6-luna'
  },
  google: {
    id: 'google',
    name: 'Google',
    family: 'Gemini',
    keyUrl: 'https://aistudio.google.com/apikey',
    keySite: 'aistudio.google.com',
    pricingUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
    envVar: 'GEMINI_API_KEY',
    placeholder: 'AIza…',
    testModel: 'gemini-3.1-flash-lite'
  }
}

/** A model's API id, for example "claude-sonnet-5-5", "gpt-6.2-sol" or "gemini-4-carbon". */
export type ModelId = string

export interface ModelInfo {
  id: ModelId
  provider: AiProvider
  label: string
  blurb: string
  inputPerM: number
  outputPerM: number
  /** price of tokens read from the prompt cache */
  cacheReadPerM: number
  /** price of tokens written to the prompt cache (Anthropic only; the others charge nothing extra) */
  cacheWritePerM: number
  /** some models cost more once a prompt passes a size; the whole request is then charged at these rates */
  longPrompt?: {
    aboveTokens: number
    inputPerM: number
    outputPerM: number
    cacheReadPerM?: number
  }
  /** the API can re-run a refused request on another model (Anthropic only, not Haiku 5.5) */
  supportsFallbacks: boolean
  /** OpenAI "pro" models choose their own reasoning effort: none is sent */
  fixedEffort?: boolean
}

/** OpenAI charges double input (and 1.5x output) for the whole request above 272K input tokens. */
function openaiLong(input: number, output: number, cached: number): ModelInfo['longPrompt'] {
  return {
    aboveTokens: 272_000,
    inputPerM: input * 2,
    outputPerM: output * 1.5,
    cacheReadPerM: cached * 2
  }
}

function gpt(
  id: string,
  label: string,
  blurb: string,
  input: number,
  cached: number | null,
  output: number,
  extra: Partial<ModelInfo> = {}
): ModelInfo {
  return {
    id,
    provider: 'openai',
    label,
    blurb,
    inputPerM: input,
    outputPerM: output,
    cacheReadPerM: cached ?? input,
    cacheWritePerM: 0,
    longPrompt: openaiLong(input, output, cached ?? input),
    supportsFallbacks: false,
    ...extra
  }
}

function gemini(
  id: string,
  label: string,
  blurb: string,
  input: number,
  cached: number,
  output: number,
  extra: Partial<ModelInfo> = {}
): ModelInfo {
  return {
    id,
    provider: 'google',
    label,
    blurb,
    inputPerM: input,
    outputPerM: output,
    cacheReadPerM: cached,
    cacheWritePerM: 0,
    supportsFallbacks: false,
    ...extra
  }
}

export const MODELS: readonly ModelInfo[] = [
  // ------------------------------------------------------------------ Anthropic (Claude)
  {
    id: 'claude-haiku-5-5',
    provider: 'anthropic',
    label: 'Claude Haiku 5.5',
    blurb: 'Fastest and cheapest Claude. Good for synonyms, titles and keyword ideas.',
    inputPerM: 0.1,
    outputPerM: 0.5,
    cacheReadPerM: 0.01, // assumed 0.1x input; not listed separately
    cacheWritePerM: 0.125,
    longPrompt: { aboveTokens: 100_000, inputPerM: 0.5, outputPerM: 2.5 },
    supportsFallbacks: false
  },
  {
    id: 'claude-sonnet-5-5',
    provider: 'anthropic',
    label: 'Claude Sonnet 5.5',
    blurb: 'Balanced quality and cost. Recommended for writing articles.',
    inputPerM: 2,
    outputPerM: 10,
    cacheReadPerM: 0.1,
    cacheWritePerM: 2.5,
    supportsFallbacks: true
  },
  {
    id: 'claude-opus-5-5',
    provider: 'anthropic',
    label: 'Claude Opus 5.5',
    blurb: 'Higher quality for demanding writing. About twice the cost of Sonnet.',
    inputPerM: 4,
    outputPerM: 20,
    cacheReadPerM: 0.2,
    cacheWritePerM: 5,
    supportsFallbacks: true
  },
  {
    id: 'claude-fable-5-2',
    provider: 'anthropic',
    label: 'Claude Fable 5.2',
    blurb: 'Most capable and most expensive Claude. Rarely needed for articles.',
    inputPerM: 8,
    outputPerM: 40,
    cacheReadPerM: 0.2,
    cacheWritePerM: 10,
    supportsFallbacks: true
  },

  // ------------------------------------------------------------------- OpenAI (ChatGPT)
  gpt(
    'gpt-6-luna',
    'GPT-6 Luna',
    'Fastest and cheapest GPT. Good for synonyms, titles and keyword ideas.',
    0.1,
    0.01,
    0.5
  ),
  gpt(
    'gpt-6.1-terra',
    'GPT-6.1 Terra',
    'Low-cost GPT with good writing. A cheaper choice for articles.',
    1,
    0.05,
    5
  ),
  gpt(
    'gpt-6.2-sol',
    'GPT-6.2 Sol',
    "OpenAI's balanced flagship. A good choice for writing articles.",
    2,
    0.1,
    10
  ),
  gpt(
    'gpt-6.2-astra',
    'GPT-6.2 Astra',
    'Most capable GPT and the most expensive. Rarely needed for articles.',
    8,
    0.4,
    40
  ),
  gpt('gpt-6.1-sol', 'GPT-6.1 Sol', 'Previous Sol. Same price as GPT-6.2 Sol.', 2, 0.1, 10),
  gpt('gpt-6-sol', 'GPT-6 Sol', 'Older Sol. Same price as GPT-6.2 Sol.', 2, 0.2, 10),
  gpt('gpt-6-astra', 'GPT-6 Astra', 'Older Astra. Costs more than GPT-6.2 Astra.', 10, 1, 50),
  gpt('gpt-5.6-luna', 'GPT-5.6 Luna', 'Older small model. GPT-6 Luna is cheaper.', 0.2, 0.02, 1.2),
  gpt('gpt-5.6-terra', 'GPT-5.6 Terra', 'Older mid-size model.', 2, 0.2, 12),
  gpt('gpt-5.6-sol', 'GPT-5.6 Sol', 'Older large model.', 5, 0.5, 30),
  gpt('gpt-5.5', 'GPT-5.5', 'Older model.', 5, 0.5, 30),
  gpt('gpt-5.4', 'GPT-5.4', 'Older model.', 2.5, 0.25, 15),
  gpt('gpt-5.4-mini', 'GPT-5.4 mini', 'Older small model.', 0.75, 0.075, 4.5, {
    longPrompt: undefined
  }),
  gpt('gpt-5.2', 'GPT-5.2', 'Older model.', 1.75, 0.175, 14, { longPrompt: undefined }),
  gpt(
    'gpt-5.5-pro',
    'GPT-5.5 pro',
    'Thinks for a long time. Very slow and very expensive.',
    30,
    null,
    180,
    { fixedEffort: true }
  ),
  gpt(
    'gpt-5.4-pro',
    'GPT-5.4 pro',
    'Thinks for a long time. Very slow and very expensive.',
    30,
    null,
    180,
    { fixedEffort: true }
  ),
  gpt(
    'gpt-5.2-pro',
    'GPT-5.2 pro',
    'Thinks for a long time. Very slow and very expensive.',
    21,
    null,
    168,
    { fixedEffort: true, longPrompt: undefined }
  ),

  // -------------------------------------------------------------------- Google (Gemini)
  gemini(
    'gemini-3.1-flash-lite',
    'Gemini 3.1 Flash-Lite',
    'Fastest and cheapest Gemini. Good for synonyms, titles and keyword ideas.',
    0.25,
    0.025,
    1.5
  ),
  gemini(
    'gemini-3.5-flash-lite',
    'Gemini 3.5 Flash-Lite',
    'Newer Flash-Lite. Slightly better and slightly dearer.',
    0.3,
    0.03,
    2.5
  ),
  // 3.8 and 3.6 Flash are half price until 31 Dec 2026; the regular price is used so estimates stay safe
  gemini(
    'gemini-3.8-flash',
    'Gemini 3.8 Flash',
    'Fast, low-cost Gemini with good writing. Half price until 31 Dec 2026.',
    1.5,
    0.15,
    7.5
  ),
  gemini(
    'gemini-3.6-flash',
    'Gemini 3.6 Flash',
    'Previous Flash. Half price until 31 Dec 2026.',
    1.5,
    0.15,
    7.5
  ),
  gemini(
    'gemini-4-hydrogen',
    'Gemini 4 Hydrogen',
    'Smallest Gemini 4. A good choice for writing articles.',
    1.5,
    0.075,
    7.5
  ),
  gemini('gemini-4-neon', 'Gemini 4 Neon', 'Mid-size Gemini 4.', 3, 0.15, 15),
  gemini(
    'gemini-4-carbon',
    'Gemini 4 Carbon',
    'Most capable Gemini and the most expensive. Rarely needed for articles.',
    4,
    0.2,
    20
  ),
  gemini(
    'gemini-3.1-pro-preview',
    'Gemini 3.1 Pro (preview)',
    'Preview model: may change or be withdrawn.',
    2,
    0.2,
    12,
    {
      longPrompt: { aboveTokens: 200_000, inputPerM: 4, outputPerM: 18, cacheReadPerM: 0.4 }
    }
  ),
  gemini(
    'gemini-3-flash-preview',
    'Gemini 3 Flash (preview)',
    'Preview model: may change or be withdrawn.',
    0.5,
    0.05,
    3
  ),
  gemini(
    'gemini-2.5-flash-lite',
    'Gemini 2.5 Flash-Lite',
    'Oldest and cheapest. Google only offers it to accounts that used 2.5 models before.',
    0.1,
    0.01,
    0.4
  )
]

export const DEFAULT_QUALITY_MODEL: ModelId = 'claude-sonnet-5-5'
export const DEFAULT_FAST_MODEL: ModelId = 'claude-haiku-5-5'

export function modelInfo(id: string): ModelInfo | undefined {
  return MODELS.find((m) => m.id === id)
}

export function isModelId(id: unknown): id is ModelId {
  return typeof id === 'string' && MODELS.some((m) => m.id === id)
}

/** Which company runs a model. Unknown ids are treated as Claude (the only kind there used to be). */
export function providerOf(id: string): AiProvider {
  return modelInfo(id)?.provider ?? 'anthropic'
}

export interface Usage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export const NO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite
  }
}

/** Dollar cost of the tokens used. Unknown models cost 0 here (the caller shows tokens instead). */
export function costOf(usage: Usage, modelId: string): number {
  const m = modelInfo(modelId)
  if (!m) return 0
  const promptTokens = usage.input + usage.cacheRead + usage.cacheWrite
  const long = m.longPrompt && promptTokens > m.longPrompt.aboveTokens ? m.longPrompt : undefined
  const inRate = long?.inputPerM ?? m.inputPerM
  const outRate = long?.outputPerM ?? m.outputPerM
  const readRate = long?.cacheReadPerM ?? m.cacheReadPerM
  const dollars =
    (usage.input * inRate +
      usage.output * outRate +
      usage.cacheRead * readRate +
      usage.cacheWrite * m.cacheWritePerM) /
    1_000_000
  return Math.round(dollars * 1e8) / 1e8
}

export function formatUsd(n: number): string {
  if (n === 0) return '$0.00'
  if (n < 0.01) return `$${n.toFixed(4)}`
  if (n < 1) return `$${n.toFixed(3)}`
  return `$${n.toFixed(2)}`
}
