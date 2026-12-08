import type { BulkItem } from '../core/ai/bulkInput'
import { MAX_INSTRUCTIONS, type Brief, type DraftPart } from '../core/ai/prompts'
import type { OutlineSection } from '../core/ai/parse'
import type { MagicWordsApi } from '../shared/api'
import { encodeAiError } from '../shared/aiError'
import { AiError } from './ai/errors'
import type { BulkDefaults } from './ai/bulk'
import type { AiService } from './ai/service'
import { KeyError } from './ai/vault'
import { int, obj, oneOf, str, strList } from './validate'
import { isArticleFormat, type ArticleFormat } from '../core/formats'
import { AI_PROVIDERS, PROVIDERS, type AiProvider } from '../core/ai/models'

const aiProvider = (v: unknown): AiProvider => oneOf(v, 'provider', AI_PROVIDERS)

/** Catch the commonest slip: a key from one company pasted into another company's box. */
function checkKeyFits(provider: AiProvider, key: string): void {
  const k = key.trim()
  const owner: AiProvider | null = k.startsWith('sk-ant-')
    ? 'anthropic'
    : k.startsWith('AIza')
      ? 'google'
      : k.startsWith('sk-')
        ? 'openai'
        : null
  if (owner && owner !== provider) {
    throw new KeyError(
      `That looks like a key from ${PROVIDERS[owner].name}, not ${PROVIDERS[provider].name}. Paste it in the ${PROVIDERS[owner].name} box instead.`
    )
  }
}

/** AI text goes to a paid service: cap what one request can send. */
const MAX_AI_TEXT = 400_000
const EDIT_ACTIONS = ['paraphrase', 'simplify', 'expand', 'shorten', 'tone'] as const

type AiKey =
  | 'aiStatus'
  | 'aiSaveKey'
  | 'aiClearKey'
  | 'aiTestKey'
  | 'aiSaveSettings'
  | 'aiSynonyms'
  | 'aiEdit'
  | 'aiRewriteArticle'
  | 'aiTitles'
  | 'aiOutline'
  | 'aiDraft'
  | 'aiMeta'
  | 'aiResearch'
  | 'aiReview'
  | 'aiCancel'
  | 'bulkStart'
  | 'bulkPause'
  | 'bulkResume'
  | 'bulkCancel'
  | 'bulkRetryFailed'
  | 'bulkState'

export type AiHandlers = {
  [K in AiKey]: (...args: unknown[]) => Promise<Awaited<ReturnType<MagicWordsApi[K]>>>
}

// ------------------------------------------------------------------ checking the input

const requestId = (v: unknown): string => {
  const s = str(v, 'requestId', 80)
  if (!s) throw new Error('requestId is required')
  return s
}

const aiText = (v: unknown, name: string): string => {
  const s = str(v, name, MAX_AI_TEXT)
  if (!s.trim()) throw new Error(`There is no text to send.`)
  return s
}

function briefFrom(v: unknown): Brief {
  const o = obj(v, 'brief')
  const keyword = str(o.keyword, 'keyword', 200).trim()
  if (!keyword) throw new Error('A main keyword is required.')
  return {
    keyword,
    secondary: strList(o.secondary ?? [], 'secondary keywords', 10, 120),
    audience: str(o.audience ?? '', 'audience', 300),
    tone: str(o.tone ?? '', 'tone', 200),
    words: int(o.words, 'words', 100, 5000),
    format: formatFrom(o.format),
    instructions: instructionsFrom(o.instructions)
  }
}

/** Optional custom instructions: missing or blank means none. */
function instructionsFrom(v: unknown): string | undefined {
  if (v === undefined) return undefined
  const s = str(v, 'custom instructions', MAX_INSTRUCTIONS).trim()
  return s || undefined
}

/** An optional format: missing or '' means none. */
function formatFrom(v: unknown): ArticleFormat | undefined {
  if (v === undefined || v === '') return undefined
  if (!isArticleFormat(v)) throw new Error('format is not valid')
  return v
}

function outlineFrom(v: unknown): OutlineSection[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > 14)
    throw new Error('The outline needs 1 to 14 sections.')
  return v.map((s) => {
    const o = obj(s, 'outline section')
    const heading = str(o.heading, 'heading', 200).trim()
    if (!heading) throw new Error('Every section needs a heading.')
    return { heading, points: strList(o.points ?? [], 'points', 8, 300) }
  })
}

function partFrom(v: unknown, outline: OutlineSection[]): DraftPart {
  const o = obj(v, 'part')
  const kind = oneOf(o.kind, 'part', ['intro', 'section'] as const)
  if (kind === 'intro') return { kind }
  return { kind, index: int(o.index, 'section', 0, outline.length - 1) }
}

function itemsFrom(v: unknown): BulkItem[] {
  if (!Array.isArray(v) || v.length > 50) throw new Error('A run can write at most 50 articles.')
  return v.map((x) => {
    const o = obj(x, 'item')
    return {
      keyword: str(o.keyword, 'keyword', 200).trim(),
      audience: typeof o.audience === 'string' ? o.audience.slice(0, 300) : undefined,
      tone: typeof o.tone === 'string' ? o.tone.slice(0, 200) : undefined,
      words: typeof o.words === 'number' ? int(o.words, 'words', 100, 5000) : undefined,
      format: formatFrom(o.format),
      instructions: instructionsFrom(o.instructions)
    }
  })
}

function defaultsFrom(v: unknown): BulkDefaults {
  const o = obj(v, 'defaults')
  return {
    audience: str(o.audience ?? '', 'audience', 300),
    tone: str(o.tone ?? '', 'tone', 200),
    words: int(o.words, 'words', 100, 5000),
    format: formatFrom(o.format),
    instructions: instructionsFrom(o.instructions)
  }
}

/** The page cannot see an error's type, only its text, so the code goes into the text. */
export async function coded<T>(p: Promise<T>): Promise<T> {
  try {
    return await p
  } catch (e) {
    if (e instanceof AiError) throw new Error(encodeAiError(e.code, e.message), { cause: e })
    if (e instanceof KeyError) throw new Error(encodeAiError('key', e.message), { cause: e })
    throw e
  }
}

// -------------------------------------------------------------------------- the handlers

export function aiHandlers(ai: AiService, defaultProject: () => number): AiHandlers {
  const project = (v: unknown): number => int(v ?? defaultProject(), 'projectId', 0)

  return {
    aiStatus: async () => ai.status(),

    aiSaveKey: async (p, key, sessionOnly) =>
      coded(
        (async () => {
          const prov = aiProvider(p)
          const vault = ai.vaults[prov]
          const k = str(key, 'key', 500)
          checkKeyFits(prov, k)
          if (sessionOnly === true) vault.useForSession(k)
          else vault.save(k)
          return vault.status()
        })()
      ),
    aiClearKey: async (p) => {
      const vault = ai.vaults[aiProvider(p)]
      vault.clear()
      return vault.status()
    },
    aiTestKey: async (p) =>
      coded(ai.tasks.testConnection({ model: PROVIDERS[aiProvider(p)].testModel })),
    aiSaveSettings: async (patch) => ai.saveSettings(patch),

    aiSynonyms: async (req) => {
      const o = obj(req, 'request')
      const projectId = project(o.projectId)
      return coded(
        ai.run('synonyms', projectId, (opts) =>
          ai.tasks.contextualSynonyms(
            { sentence: str(o.sentence, 'sentence', 2000), word: str(o.word, 'word', 200) },
            opts
          )
        )
      )
    },

    aiEdit: async (req) => {
      const o = obj(req, 'request')
      const text = aiText(o.text, 'text')
      const action = oneOf(o.action, 'action', EDIT_ACTIONS)
      const tone = typeof o.tone === 'string' ? o.tone.slice(0, 100) : undefined
      return coded(
        ai.run(requestId(o.requestId), project(o.projectId), (opts) =>
          ai.tasks.editSelection({ text, action, tone }, opts)
        )
      )
    },

    aiRewriteArticle: async (req) => {
      const o = obj(req, 'request')
      const text = aiText(o.text, 'text')
      const action = oneOf(o.action, 'action', EDIT_ACTIONS)
      const tone = typeof o.tone === 'string' ? o.tone.slice(0, 100) : undefined
      const instructions = instructionsFrom(o.instructions)
      return coded(
        ai.run(requestId(o.requestId), project(o.projectId), (opts) =>
          ai.tasks.rewriteArticle({ text, action, tone, instructions }, opts)
        )
      )
    },

    aiTitles: async (req) => {
      const o = obj(req, 'request')
      const brief = briefFrom(o.brief)
      return coded(
        ai.run(requestId(o.requestId), project(o.projectId), (opts) =>
          ai.tasks.suggestTitles(brief, opts)
        )
      )
    },

    aiOutline: async (req) => {
      const o = obj(req, 'request')
      const brief = briefFrom(o.brief)
      const title = str(o.title, 'title', 300).trim()
      if (!title) throw new Error('A title is required.')
      const sections = int(o.sections, 'sections', 1, 14)
      return coded(
        ai.run(requestId(o.requestId), project(o.projectId), (opts) =>
          ai.tasks.proposeOutline(brief, title, sections, opts)
        )
      )
    },

    aiDraft: async (req) => {
      const o = obj(req, 'request')
      const brief = briefFrom(o.brief)
      const outline = outlineFrom(o.outline)
      const input = {
        brief,
        title: str(o.title, 'title', 300),
        outline,
        part: partFrom(o.part, outline),
        written: str(o.written ?? '', 'written', MAX_AI_TEXT)
      }
      return coded(
        ai.run(requestId(o.requestId), project(o.projectId), (opts) =>
          ai.tasks.draftPart(input, opts)
        )
      )
    },

    aiMeta: async (req) => {
      const o = obj(req, 'request')
      const input = {
        title: str(o.title, 'title', 300),
        keyword: str(o.keyword, 'keyword', 200),
        article: aiText(o.article, 'article'),
        instructions: instructionsFrom(o.instructions)
      }
      return coded(
        ai.run(requestId(o.requestId), project(o.projectId), (opts) =>
          ai.tasks.writeMeta(input, opts)
        )
      )
    },

    aiResearch: async (req) => {
      const o = obj(req, 'request')
      const seed = str(o.seed, 'seed', 200).trim()
      if (!seed) throw new Error('Enter a keyword to research.')
      const input = {
        seed,
        audience: typeof o.audience === 'string' ? o.audience.slice(0, 300) : undefined,
        existing: o.existing === undefined ? [] : strList(o.existing, 'existing', 100, 200)
      }
      return coded(
        ai.run(requestId(o.requestId), project(o.projectId), (opts) =>
          ai.tasks.researchKeywords(input, opts)
        )
      )
    },

    aiReview: async (req) => {
      const o = obj(req, 'request')
      const input = {
        article: aiText(o.article, 'article'),
        keyword: typeof o.keyword === 'string' ? o.keyword.slice(0, 200) : undefined
      }
      return coded(
        ai.run(requestId(o.requestId), project(o.projectId), (opts) =>
          ai.tasks.reviewForAiSearch(input, opts)
        )
      )
    },

    aiCancel: async (id) => ai.cancel(str(id, 'requestId', 80)),

    bulkStart: async (req) => {
      const o = obj(req, 'request')
      ai.bulk.start({
        items: itemsFrom(o.items),
        defaults: defaultsFrom(o.defaults),
        projectId: int(o.projectId, 'projectId', 1),
        maxCostUsd:
          typeof o.maxCostUsd === 'number' && o.maxCostUsd >= 0 && o.maxCostUsd <= 1000
            ? o.maxCostUsd
            : 0,
        paid:
          typeof o.paid === 'object' && o.paid !== null
            ? {
                plagiarism: (o.paid as Record<string, unknown>).plagiarism === true,
                detect: (o.paid as Record<string, unknown>).detect === true
              }
            : undefined
      })
      return ai.bulk.state()
    },
    bulkPause: async () => (ai.bulk.pause(), ai.bulk.state()),
    bulkResume: async () => (ai.bulk.resume(), ai.bulk.state()),
    bulkCancel: async () => (ai.bulk.cancel(), ai.bulk.state()),
    bulkRetryFailed: async () => (ai.bulk.retryFailed(), ai.bulk.state()),
    bulkState: async () => ai.bulk.state()
  }
}
