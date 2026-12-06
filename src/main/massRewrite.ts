import { mkdir, writeFile } from 'node:fs/promises'
import { join, parse as parsePath } from 'node:path'
import { generateMany } from '../core/spintax/generate'
import { stripSpins } from '../core/spintax/convert'
import { parse } from '../core/spintax/parse'
import { generateFromTemplate, type TemplateData } from '../core/spintax/template'
import {
  uniqueness,
  uniquenessReport,
  type NamedText,
  type UniquenessReport
} from '../core/seo/uniqueness'
import { buildFileName } from '../core/text/filename'

export const MAX_MASS_COUNT = 10_000

export interface MassRewriteOptions {
  text: string
  /** how many articles (template "sets" mode: how many rounds through the rows) */
  count: number
  dir: string
  pattern: string
  title: string
  seed?: string | number
  /** phrases every version must keep (protected / target keywords) */
  required?: string[]
  /** every version must be at least this many percent different from the original (0 = no rule) */
  minUniqueness?: number
  /** saved articles to compare the versions with */
  library?: NamedText[]
  template?: { data: TemplateData; mode: 'sets' | 'random' }
}

export interface MassRewriteProgress {
  done: number
  total: number
}

export interface MassRewriteResult {
  requested: number
  generated: number
  written: string[]
  failed: Array<{ file: string; error: string }>
  cancelled: boolean
  /** fewer different versions exist than were asked for */
  exhausted: boolean
  /** how different the versions are from the original and from each other (not for CSV templates) */
  report?: UniquenessReport
}

const exists = (e: unknown): boolean => (e as NodeJS.ErrnoException)?.code === 'EEXIST'

/** Write `text` to a new file; never overwrite: "a.txt" becomes "a (2).txt" if it exists. */
async function writeNew(dir: string, name: string, text: string): Promise<string> {
  const { name: stem, ext } = parsePath(name)
  for (let i = 1; i < 10_000; i++) {
    const file = join(dir, i === 1 ? name : `${stem} (${i})${ext}`)
    try {
      await writeFile(file, text, { encoding: 'utf8', flag: 'wx' })
      return file
    } catch (e) {
      if (!exists(e)) throw e
    }
  }
  throw new Error(`Too many files called ${name}`)
}

export async function massRewrite(
  opts: MassRewriteOptions,
  onProgress: (p: MassRewriteProgress) => void = () => {},
  signal?: AbortSignal
): Promise<MassRewriteResult> {
  const count = Math.floor(opts.count)
  if (!(count >= 1 && count <= MAX_MASS_COUNT)) {
    throw new Error(`Choose between 1 and ${MAX_MASS_COUNT} articles.`)
  }

  const original = stripSpins(opts.text, 'first')
  const minUniq = Math.max(0, Math.min(100, opts.minUniqueness ?? 0))
  const accept =
    minUniq > 0 ? (v: string): boolean => uniqueness(v, original) >= minUniq : undefined

  let texts: string[]
  let requested = count
  let report: UniquenessReport | undefined
  if (opts.template && opts.template.data.rows.length > 0) {
    requested = opts.template.mode === 'sets' ? opts.template.data.rows.length * count : count
    texts = generateFromTemplate(opts.text, opts.template.data, {
      mode: opts.template.mode,
      count,
      seed: opts.seed,
      required: opts.required,
      accept
    }).map((a) => a.text)
  } else {
    const r = generateMany(parse(opts.text).nodes, count, {
      seed: opts.seed,
      required: opts.required,
      accept
    })
    texts = r.versions
    report = uniquenessReport(original, texts, {
      minUniqueness: minUniq || 30,
      library: opts.library
    })
  }
  const exhausted = texts.length < requested

  await mkdir(opts.dir, { recursive: true })
  const result: MassRewriteResult = {
    requested,
    generated: texts.length,
    written: [],
    failed: [],
    cancelled: false,
    exhausted,
    report
  }
  for (let i = 0; i < texts.length; i++) {
    if (signal?.aborted) {
      result.cancelled = true
      break
    }
    const name = buildFileName(opts.pattern, { title: opts.title, n: i + 1, total: texts.length })
    try {
      result.written.push(await writeNew(opts.dir, name, texts[i] as string))
    } catch (e) {
      result.failed.push({ file: name, error: e instanceof Error ? e.message : String(e) })
    }
    onProgress({ done: i + 1, total: texts.length })
  }
  return result
}
