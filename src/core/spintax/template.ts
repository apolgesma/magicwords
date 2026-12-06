import Papa from 'papaparse'
import { parse } from './parse'
import { createRng } from './rng'
import { generateMany } from './generate'

/**
 * CSV templates: a spreadsheet with a header row, and [column] placeholders in the article.
 *
 *   name;color;size
 *   Sony x4;brown;big
 *
 *   "The [name] comes in [color]."
 */

export interface TemplateData {
  columns: string[]
  rows: Array<Record<string, string>>
  /** rows that had fewer fields than the header (kept, missing fields are empty) */
  incompleteRows: number
}

const BOM = 0xfeff

export function parseTemplateCsv(content: string): TemplateData {
  const text = content.charCodeAt(0) === BOM ? content.slice(1) : content
  const result = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
    transform: (v) => v.trim()
  })
  const columns = (result.meta.fields ?? []).filter((c) => c !== '')
  const rows = result.data.map((r) => {
    const row: Record<string, string> = {}
    for (const c of columns) row[c] = r[c] ?? ''
    return row
  })
  const incompleteRows = result.errors.filter((e) => e.code === 'TooFewFields').length
  return { columns, rows, incompleteRows }
}

const PLACEHOLDER = /\[([^[\]\r\n]{1,60})\]/g
const RESERVED = new Set(['spin', '/spin'])

/** Names used as [placeholders] in the text, without duplicates. [spin] tags are not placeholders. */
export function findPlaceholders(text: string): string[] {
  const seen = new Map<string, string>()
  for (const m of text.matchAll(PLACEHOLDER)) {
    const name = (m[1] as string).trim()
    if (!RESERVED.has(name.toLowerCase()) && !seen.has(name.toLowerCase())) {
      seen.set(name.toLowerCase(), name)
    }
  }
  return [...seen.values()]
}

/** Placeholders that have no matching column. */
export function missingColumns(text: string, columns: string[]): string[] {
  const have = new Set(columns.map((c) => c.toLowerCase()))
  return findPlaceholders(text).filter((p) => !have.has(p.toLowerCase()))
}

/** Replace [column] with the row's value. Unknown placeholders are left as they are. */
export function fillTemplate(text: string, row: Record<string, string>): string {
  const lookup = new Map(Object.entries(row).map(([k, v]) => [k.toLowerCase(), v]))
  return text.replace(PLACEHOLDER, (whole, name: string) => {
    const key = name.trim().toLowerCase()
    if (RESERVED.has(key)) return whole
    return lookup.has(key) ? (lookup.get(key) as string) : whole
  })
}

export interface TemplateArticle {
  text: string
  /** index of the CSV row that filled it in */
  row: number
}

export interface TemplateOptions {
  mode: 'sets' | 'random'
  /** sets: how many times to go through all rows. random: how many articles to make. */
  count: number
  seed?: number | string
  required?: string[]
  accept?: (version: string) => boolean
}

/**
 * Create articles from a spun template.
 *  - sets:   one article per row, repeated `count` times, each with a different spin
 *  - random: `count` articles, each using a randomly chosen row
 */
export function generateFromTemplate(
  source: string,
  data: TemplateData,
  opts: TemplateOptions
): TemplateArticle[] {
  if (data.rows.length === 0) return []
  const rng = createRng(opts.seed ?? Date.now())
  const nodes = parse(source).nodes
  const total = opts.mode === 'sets' ? data.rows.length * Math.max(1, opts.count) : opts.count
  const spun = generateMany(nodes, total, {
    seed: opts.seed,
    unique: true,
    required: opts.required,
    accept: opts.accept
  }).versions
  // Fewer distinct spins than articles: reuse spins that passed the rules (the row data still
  // differs). Never invent unchecked ones: they could drop a protected keyword.
  if (spun.length === 0) return []
  const distinct = spun.length
  while (spun.length < total) spun.push(spun[spun.length % distinct] as string)

  return spun.map((text, i) => {
    const row = opts.mode === 'sets' ? i % data.rows.length : rng.int(data.rows.length)
    return { text: fillTemplate(text, data.rows[row] as Record<string, string>), row }
  })
}
