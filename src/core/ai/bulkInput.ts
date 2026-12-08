import Papa from 'papaparse'
import { isArticleFormat, type ArticleFormat } from '../formats'
import { MAX_INSTRUCTIONS } from './prompts'

/** The bulk generator writes at most this many articles in one run. */
export const MAX_BULK = 50

export interface BulkItem {
  keyword: string
  audience?: string
  tone?: string
  words?: number
  format?: ArticleFormat
  /** this keyword's own custom instructions, added to the run's */
  instructions?: string
}

export interface BulkInput {
  items: BulkItem[]
  /** lines that were skipped, and why */
  ignored: { blank: number; duplicate: number }
  /** more than MAX_BULK were given: the rest were left out */
  overCap: number
  columns: string[]
  /** rows whose instructions were longer than MAX_INSTRUCTIONS and were cut */
  longInstructions: number
}

const BOM = 0xfeff

/** A format column accepts the id ("howto") or words from the name ("how-to", "list", "review"). */
const FORMAT_WORDS: Array<[RegExp, ArticleFormat]> = [
  [/how/, 'howto'],
  [/list/, 'listicle'],
  [/expla|what is|defin/, 'explainer'],
  [/compar|review|vs/, 'comparison'],
  [/local|service|city|town/, 'local']
]
export function formatFromCell(v: string | undefined): ArticleFormat | undefined {
  const t = (v ?? '').trim().toLowerCase()
  if (!t) return undefined
  if (isArticleFormat(t)) return t
  return FORMAT_WORDS.find(([re]) => re.test(t))?.[1]
}

/** Strip list markers ("1.", "-", "*") that people paste along with a list of keywords. */
function cleanLine(s: string): string {
  return s.replace(/^\s*(?:[-*•]|\d{1,3}[.)])\s+/, '').trim()
}

/**
 * Read a list of keywords: one per line, or a CSV with a header row containing "keyword" and,
 * optionally, "audience", "tone", "words", "format" and "instructions" (or "prompt"). Duplicates and blank lines are dropped, and the
 * list is cut at MAX_BULK.
 */
export function parseBulkInput(raw: string): BulkInput {
  const text = raw.charCodeAt(0) === BOM ? raw.slice(1) : raw
  const ignored = { blank: 0, duplicate: 0 }
  const seen = new Set<string>()
  const items: BulkItem[] = []
  let columns: string[] = ['keyword']
  let longInstructions = 0

  const add = (item: BulkItem): void => {
    const keyword = item.keyword.replace(/\s+/g, ' ').trim()
    if (!keyword) {
      ignored.blank++
      return
    }
    const k = keyword.toLowerCase()
    if (seen.has(k)) {
      ignored.duplicate++
      return
    }
    seen.add(k)
    items.push({ ...item, keyword })
  }

  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  const looksLikeCsv = /[,;\t]/.test(firstLine) && /\bkeywords?\b/i.test(firstLine)
  if (looksLikeCsv) {
    const parsed = Papa.parse<Record<string, string>>(text, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) =>
        h
          .trim()
          .toLowerCase()
          .replace(/^keywords$/, 'keyword')
          .replace(/^(?:prompts?|custom instructions|instruction)$/, 'instructions')
    })
    columns = (parsed.meta.fields ?? []).filter(Boolean)
    for (const row of parsed.data) {
      const words = Number.parseInt(row.words ?? '', 10)
      const own = row.instructions?.trim() ?? ''
      if (own.length > MAX_INSTRUCTIONS) longInstructions++
      add({
        keyword: row.keyword ?? '',
        audience: row.audience?.trim() || undefined,
        tone: row.tone?.trim() || undefined,
        words: Number.isFinite(words) && words >= 100 && words <= 5000 ? words : undefined,
        format: formatFromCell(row.format),
        instructions: own.slice(0, MAX_INSTRUCTIONS).trim() || undefined
      })
    }
  } else {
    // a newline at the very end is not a blank line
    for (const line of text.replace(/\r?\n$/, '').split(/\r?\n/)) add({ keyword: cleanLine(line) })
  }

  const overCap = Math.max(0, items.length - MAX_BULK)
  return { items: items.slice(0, MAX_BULK), ignored, overCap, columns, longInstructions }
}
