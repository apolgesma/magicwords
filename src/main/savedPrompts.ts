/**
 * The writer's saved custom instructions ("saved prompts"): named texts to reuse in the article
 * wizard, Rewrite article and bulk runs. One may be the default, filled in when those open.
 * Kept as one JSON value in the settings table.
 */
import { MAX_INSTRUCTIONS } from '../core/ai/prompts'

export const MAX_PROMPT_NAME = 80
export const MAX_SAVED_PROMPTS = 100

export interface SavedPrompt {
  name: string
  text: string
}

export interface SavedPrompts {
  /** sorted by name */
  prompts: SavedPrompt[]
  /** the name of the prompt filled in by default, or null for none */
  defaultName: string | null
}

interface Store {
  getSetting(key: string): string | undefined
  setSetting(key: string, value: string): void
}

const KEY = 'saved_prompts'

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
const byName = (a: SavedPrompt, b: SavedPrompt): number =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })

function cleanName(v: unknown): string {
  if (typeof v !== 'string') throw new Error('The prompt needs a name.')
  const name = v.replace(/\s+/g, ' ').trim()
  if (!name) throw new Error('The prompt needs a name.')
  if (name.length > MAX_PROMPT_NAME)
    throw new Error(`A prompt name can be at most ${MAX_PROMPT_NAME} characters.`)
  return name
}

function cleanText(v: unknown): string {
  if (typeof v !== 'string') throw new Error('The prompt has no text.')
  const text = v.trim()
  if (!text) throw new Error('The prompt has no text.')
  if (text.length > MAX_INSTRUCTIONS)
    throw new Error(`A prompt can be at most ${MAX_INSTRUCTIONS.toLocaleString()} characters.`)
  return text
}

export function loadSavedPrompts(store: Store): SavedPrompts {
  let o: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(store.getSetting(KEY) ?? '{}')
    if (parsed && typeof parsed === 'object') o = parsed as Record<string, unknown>
  } catch {
    // a damaged value counts as no saved prompts
  }
  const prompts: SavedPrompt[] = []
  for (const p of Array.isArray(o.prompts) ? (o.prompts as unknown[]) : []) {
    if (!p || typeof p !== 'object') continue
    const { name, text } = p as Record<string, unknown>
    try {
      const n = cleanName(name)
      if (!prompts.some((q) => sameName(q.name, n)))
        prompts.push({ name: n, text: cleanText(text) })
    } catch {
      // skip a damaged entry
    }
  }
  prompts.sort(byName)
  const d = typeof o.defaultName === 'string' ? o.defaultName : null
  const found = d === null ? undefined : prompts.find((p) => sameName(p.name, d))
  return { prompts: prompts.slice(0, MAX_SAVED_PROMPTS), defaultName: found?.name ?? null }
}

function write(store: Store, s: SavedPrompts): SavedPrompts {
  store.setSetting(KEY, JSON.stringify(s))
  return loadSavedPrompts(store)
}

/** Save a prompt under a name; a prompt with the same name (any case) is replaced. */
export function savePrompt(store: Store, name: unknown, text: unknown): SavedPrompts {
  const n = cleanName(name)
  const t = cleanText(text)
  const cur = loadSavedPrompts(store)
  const rest = cur.prompts.filter((p) => !sameName(p.name, n))
  if (rest.length >= MAX_SAVED_PROMPTS)
    throw new Error(`You can keep at most ${MAX_SAVED_PROMPTS} saved prompts. Delete one first.`)
  const wasDefault = cur.defaultName !== null && sameName(cur.defaultName, n)
  return write(store, {
    prompts: [...rest, { name: n, text: t }],
    defaultName: wasDefault ? n : cur.defaultName
  })
}

export function deletePrompt(store: Store, name: unknown): SavedPrompts {
  const n = cleanName(name)
  const cur = loadSavedPrompts(store)
  return write(store, {
    prompts: cur.prompts.filter((p) => !sameName(p.name, n)),
    defaultName: cur.defaultName !== null && sameName(cur.defaultName, n) ? null : cur.defaultName
  })
}

/** Make a saved prompt the default, or pass null for no default. */
export function setDefaultPrompt(store: Store, name: unknown): SavedPrompts {
  const cur = loadSavedPrompts(store)
  if (name === null) return write(store, { ...cur, defaultName: null })
  const n = cleanName(name)
  const found = cur.prompts.find((p) => sameName(p.name, n))
  if (!found) throw new Error(`There is no saved prompt called "${n}".`)
  return write(store, { ...cur, defaultName: found.name })
}
