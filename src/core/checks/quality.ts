import type { KeywordStat } from '../seo/keywords'
import type { CheckReport } from '../seo/types'
import { easeLabel, type Readability } from '../text/readability'
import type { DetectionResult, PlagiarismResult } from './types'

/**
 * The Quality Report: the free checks and the paid ones in one score.
 *
 * The overall figure is a weighted average of the parts that were actually measured. A part
 * that was not run is shown as "not checked" and left out, so a missing check never lowers
 * (or flatters) the score. It is a summary to guide decisions, not a verdict.
 */

export type PartStatus = 'good' | 'ok' | 'weak' | 'missing'

export interface QualityPart {
  id: 'seo' | 'geo' | 'keywords' | 'readability' | 'uniqueness' | 'plagiarism' | 'detection'
  label: string
  /** 0-100, or null when not checked */
  score: number | null
  status: PartStatus
  weight: number
  detail: string
  /** a result that can be wrong; shown with a warning */
  guideOnly?: boolean
  /** the saved result is for older text than the article now has */
  stale?: boolean
}

export interface QualityReport {
  /** 0-100, or null when nothing has been checked */
  overall: number | null
  grade: string
  parts: QualityPart[]
  checked: number
  total: number
}

export interface LocalUniqueness {
  /** share of the wording that is new, 0-100 */
  percentNew: number
  comparedWith: string
}

export interface QualityInputs {
  seo: CheckReport | null
  geo: CheckReport | null
  keywords: KeywordStat[]
  readability: Readability | null
  uniqueness: LocalUniqueness | null
  plagiarism: PlagiarismResult | null
  plagiarismStale?: boolean
  detection: DetectionResult | null
  detectionStale?: boolean
}

export const WEIGHTS = {
  seo: 25,
  geo: 15,
  keywords: 15,
  readability: 10,
  uniqueness: 10,
  plagiarism: 25,
  detection: 10
} as const

const clamp = (n: number): number => Math.max(0, Math.min(100, Math.round(n)))

export function statusOf(score: number | null): PartStatus {
  if (score === null) return 'missing'
  return score >= 80 ? 'good' : score >= 60 ? 'ok' : 'weak'
}

export function gradeOf(score: number | null): string {
  if (score === null) return 'Not checked yet'
  if (score >= 90) return 'Excellent'
  if (score >= 80) return 'Good'
  if (score >= 65) return 'Fair'
  if (score >= 50) return 'Needs work'
  return 'Weak'
}

function keywordScore(stats: KeywordStat[]): { score: number | null; detail: string } {
  if (stats.length === 0) return { score: null, detail: 'No keywords set for this project.' }
  const points = { ok: 100, low: 60, high: 55, missing: 0 } as const
  let got = 0
  let max = 0
  for (const s of stats) {
    const w = s.role === 'main' ? 2 : 1
    got += w * points[s.status]
    max += w
  }
  const bad = stats.filter((s) => s.status !== 'ok')
  return {
    score: clamp(got / max),
    detail:
      bad.length === 0
        ? `All ${stats.length} keyword${stats.length === 1 ? ' is' : 's are'} used the right amount.`
        : `${bad.length} of ${stats.length} need attention: ${bad
            .slice(0, 3)
            .map((s) => `${s.keyword} (${s.status === 'high' ? 'too many' : s.status})`)
            .join(', ')}${bad.length > 3 ? '…' : ''}.`
  }
}

export function buildQualityReport(i: QualityInputs): QualityReport {
  const parts: QualityPart[] = []
  const add = (
    id: QualityPart['id'],
    label: string,
    score: number | null,
    detail: string,
    extra: Partial<QualityPart> = {}
  ): void => {
    parts.push({
      id,
      label,
      score,
      status: statusOf(score),
      weight: WEIGHTS[id],
      detail,
      ...extra
    })
  }

  add(
    'seo',
    'SEO',
    i.seo ? i.seo.score : null,
    i.seo
      ? `${i.seo.counts.pass} passed, ${i.seo.counts.warn} to improve, ${i.seo.counts.fail} failed.`
      : 'Open the SEO tab to run it.'
  )
  add(
    'geo',
    'AI search',
    i.geo ? i.geo.score : null,
    i.geo
      ? `${i.geo.counts.pass} passed, ${i.geo.counts.warn} to improve, ${i.geo.counts.fail} failed.`
      : 'Open the AI search tab to run it.'
  )
  const kw = keywordScore(i.keywords)
  add('keywords', 'Keywords', kw.score, kw.detail)
  add(
    'readability',
    'Readability',
    i.readability && i.readability.words > 0 ? clamp((i.readability.ease - 20) * (100 / 40)) : null,
    i.readability && i.readability.words > 0
      ? `Reading ease ${Math.round(i.readability.ease)} (${easeLabel(i.readability.ease)}), about grade ${i.readability.grade.toFixed(1)}.`
      : 'No text to measure.'
  )
  add(
    'uniqueness',
    'Local uniqueness',
    i.uniqueness ? clamp(i.uniqueness.percentNew) : null,
    i.uniqueness
      ? `${Math.round(i.uniqueness.percentNew)}% of the wording is new compared with ${i.uniqueness.comparedWith}.`
      : 'Nothing to compare with yet: there are no other saved articles in this project.'
  )
  add(
    'plagiarism',
    'Web plagiarism',
    i.plagiarism ? clamp(100 - i.plagiarism.percentMatched) : null,
    i.plagiarism
      ? `${i.plagiarism.percentMatched}% of the text${i.plagiarism.approximate ? ' (at least)' : ''} was found on ${i.plagiarism.matches.length} other page${i.plagiarism.matches.length === 1 ? '' : 's'}.` +
          (i.plagiarism.testMode ? ' This was a test-mode check, not your article.' : '')
      : 'Not checked. This is a paid check you run yourself.',
    { stale: i.plagiarism ? i.plagiarismStale : undefined }
  )
  add(
    'detection',
    'AI detection',
    i.detection ? clamp(100 - i.detection.flaggedPercent) : null,
    i.detection
      ? `${i.detection.headline}. ${i.detection.flaggedPercent}% of sentences are flagged.`
      : 'Not checked. This is a paid check you run yourself.',
    { guideOnly: true, stale: i.detection ? i.detectionStale : undefined }
  )

  // a test-mode plagiarism result says nothing about the article, so it is not scored
  const testOnly = i.plagiarism?.testMode === true
  if (testOnly) {
    const p = parts.find((x) => x.id === 'plagiarism')
    if (p) {
      p.score = null
      p.status = 'missing'
    }
  }

  const scored = parts.filter((p) => p.score !== null)
  const weight = scored.reduce((n, p) => n + p.weight, 0)
  const overall =
    scored.length === 0
      ? null
      : clamp(scored.reduce((n, p) => n + (p.score as number) * p.weight, 0) / weight)
  return { overall, grade: gradeOf(overall), parts, checked: scored.length, total: parts.length }
}
