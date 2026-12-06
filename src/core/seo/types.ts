import type { ArticleFormat } from '../formats'

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'info'

/** A [from, to) range in the plain text that was checked. */
export interface TextRange {
  from: number
  to: number
}

export interface CheckItem {
  id: string
  label: string
  status: CheckStatus
  /** what was found, with numbers */
  detail: string
  /** what to do about it (shown for warnings and failures) */
  fix?: string
  /** where the problem is, so the editor can jump to it */
  at?: TextRange[]
  /** how much it counts towards the score (default 1) */
  weight?: number
}

export interface CheckReport {
  /** 0-100 */
  score: number
  items: CheckItem[]
  counts: { pass: number; warn: number; fail: number; info: number }
}

/** Page details that are not part of the article body. */
export interface PageMeta {
  metaTitle: string
  metaDescription: string
  author: string
  /** YYYY-MM-DD */
  datePublished: string
  dateModified: string
  /** the article's format (core/formats.ts), '' when none was chosen */
  format?: ArticleFormat | ''
}

export const EMPTY_META: PageMeta = {
  metaTitle: '',
  metaDescription: '',
  author: '',
  datePublished: '',
  dateModified: '',
  format: ''
}

export interface KeywordInput {
  main: string
  secondary: string[]
}

/** pass = full marks, warn = half, fail = none. Info items do not count. */
export function buildReport(items: CheckItem[]): CheckReport {
  const counts = { pass: 0, warn: 0, fail: 0, info: 0 }
  let got = 0
  let max = 0
  for (const it of items) {
    counts[it.status]++
    if (it.status === 'info') continue
    const w = it.weight ?? 1
    max += w
    got += w * (it.status === 'pass' ? 1 : it.status === 'warn' ? 0.5 : 0)
  }
  return { score: max === 0 ? 0 : Math.round((got / max) * 100), items, counts }
}

export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}
