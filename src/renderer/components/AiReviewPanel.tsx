import type { ReactElement } from 'react'
import type { PageError } from '../../shared/aiError'
import type { ReviewResult } from '../../shared/api'
import { AiErrorNote, CostLine } from './AiBits'

export interface ReviewFindingView {
  excerpt: string
  problem: string
  suggestion: string
  rewrite?: string
  /** the quote was found exactly once in the article, so it can be shown or replaced */
  located: boolean
}

interface Props {
  hasKey: boolean
  running: boolean
  error: PageError | null
  result: (ReviewResult & { costUsd: number }) | null
  findings: ReviewFindingView[]
  /** a rough cost, shown before asking */
  estimateText: string
  onReview(): void
  onCancel(): void
  onShow(index: number): void
  onApply(index: number): void
  onSettings(): void
}

/** Claude's review for AI-search readiness: findings to jump to, and rewrites to accept one by one. */
export function AiReviewPanel(p: Props): ReactElement {
  return (
    <section className="ai-review">
      <h4>AI review</h4>
      <p className="muted small">
        The AI reads the article like an answer engine would and points out weak spots, with
        rewrites you can accept one at a time. {p.estimateText}
      </p>
      <div className="row">
        {p.running ? (
          <button onClick={p.onCancel}>Cancel</button>
        ) : (
          <button
            onClick={p.onReview}
            disabled={!p.hasKey}
            title={p.hasKey ? undefined : 'Add your API key in AI settings first'}
          >
            {p.result ? 'Review again' : 'Review with AI'}
          </button>
        )}
        {!p.hasKey && (
          <button className="link" onClick={p.onSettings}>
            Set up AI
          </button>
        )}
      </div>
      <AiErrorNote error={p.error} onSettings={p.onSettings} />
      {p.running && <p className="muted">The AI is reading your article…</p>}

      {p.result && (
        <>
          {p.result.summary && <p>{p.result.summary}</p>}
          {p.findings.length === 0 && <p className="all-good">The AI found nothing to improve.</p>}
          {p.findings.map((f, i) => (
            <div key={i} className="finding">
              {f.excerpt && <blockquote>{f.excerpt}</blockquote>}
              <div>
                <strong>{f.problem}</strong>
              </div>
              {f.suggestion && <div className="muted">{f.suggestion}</div>}
              {f.rewrite && (
                <div className="rewrite">
                  <span className="muted small">Suggested rewrite</span>
                  <div>{f.rewrite}</div>
                </div>
              )}
              <div className="row">
                <button
                  className="link"
                  disabled={!f.located}
                  onClick={() => p.onShow(i)}
                  title={
                    f.located
                      ? 'Show it in the editor'
                      : 'Could not find this exact text in the article'
                  }
                >
                  show
                </button>
                {f.rewrite && (
                  <button
                    disabled={!f.located}
                    onClick={() => p.onApply(i)}
                    title={
                      f.located
                        ? 'Replace the text with the rewrite (you can undo it)'
                        : 'Could not find this exact text in the article'
                    }
                  >
                    Apply rewrite
                  </button>
                )}
              </div>
            </div>
          ))}
          {p.result.gaps.length > 0 && (
            <>
              <h4>Topics that seem to be missing</h4>
              <ul>
                {p.result.gaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </>
          )}
          <CostLine usd={p.result.costUsd} />
        </>
      )}
    </section>
  )
}
