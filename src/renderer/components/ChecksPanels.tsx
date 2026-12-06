import type { ReactElement, ReactNode } from 'react'
import type { CheckReport, PageMeta, TextRange } from '../../core/seo/types'
import { CheckList, ScoreRing } from './CheckList'
import { ModeSwitch, type CheckMode } from './KeywordsPanel'
import { PageDetails } from './PageDetails'

interface Common {
  canJump: boolean
  onJump(range: TextRange): void
  mode: CheckMode
  onMode(m: CheckMode): void
  onReroll(): void
}

export function SeoPanel(
  p: Common & {
    report: CheckReport
    meta: PageMeta
    fallbackTitle: string
    onMeta(patch: Partial<PageMeta>): void
  }
): ReactElement {
  return (
    <div className="checks-panel">
      <ModeSwitch mode={p.mode} onMode={p.onMode} onReroll={p.onReroll} />
      <ScoreRing score={p.report.score} label="SEO score" />
      <PageDetails meta={p.meta} fallbackTitle={p.fallbackTitle} onChange={p.onMeta} />
      <CheckList report={p.report} canJump={p.canJump} onJump={p.onJump} />
    </div>
  )
}

export function GeoPanel(
  p: Common & {
    report: CheckReport
    faqCount: number
    onArticleSchema(): void
    onFaqSchema(): void
    /** Claude's review, shown under the checklist */
    review?: ReactNode
  }
): ReactElement {
  return (
    <div className="checks-panel">
      <ModeSwitch mode={p.mode} onMode={p.onMode} onReroll={p.onReroll} />
      <ScoreRing score={p.report.score} label="AI-search readiness" />
      <p className="muted small disclaimer">
        These are widely recommended habits for being quoted by AI answers (Google AI Overviews,
        ChatGPT, Perplexity). They are good practice, not a guarantee: nobody outside those
        companies knows exactly how answers are chosen.
      </p>
      <div className="syn-actions">
        <button onClick={p.onArticleSchema} title="Ready-to-paste Article markup (JSON-LD)">
          Article schema
        </button>
        <button
          onClick={p.onFaqSchema}
          title="Ready-to-paste FAQPage markup (JSON-LD)"
          disabled={p.faqCount === 0}
        >
          FAQ schema{p.faqCount > 0 ? ` (${p.faqCount})` : ''}
        </button>
      </div>
      <CheckList report={p.report} canJump={p.canJump} onJump={p.onJump} />
      {p.review}
    </div>
  )
}
