import type { ReactElement } from 'react'
import type { TextRange } from '../../core/seo/types'
import { segments } from '../../core/checks/match'
import type { PageError } from '../../shared/aiError'

/** Errors where changing a setting (a key, the spend limit) is the fix. */
const SETTINGS_CODES = new Set(['no-key', 'auth', 'credits', 'limit', 'key'])

export function CheckErrorNote({
  error,
  onSettings
}: {
  error: PageError | null
  onSettings?: () => void
}): ReactElement | null {
  if (!error) return null
  return (
    <div className="ai-error" role="alert">
      <span>{error.message}</span>
      {onSettings && SETTINGS_CODES.has(error.code) && (
        <button onClick={onSettings}>Open paid checks settings</button>
      )}
    </div>
  )
}

/** The checked text with the given ranges marked. */
export function HighlightedText({
  text,
  ranges,
  className
}: {
  text: string
  ranges: TextRange[]
  className?: string
}): ReactElement {
  return (
    <div className={className ?? 'checked-text'}>
      {segments(text, ranges).map((s, i) =>
        s.hit ? (
          <mark key={i} className="web-match">
            {s.text}
          </mark>
        ) : (
          <span key={i}>{s.text}</span>
        )
      )}
    </div>
  )
}

/** A 0-100 score as a labelled bar. */
export function ScoreBar({
  score,
  status
}: {
  score: number | null
  status: 'good' | 'ok' | 'weak' | 'missing'
}): ReactElement {
  return (
    <div
      className={`scorebar ${status}`}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={score ?? undefined}
      aria-label={score === null ? 'Not checked' : `Score ${score} out of 100`}
    >
      <div style={{ width: `${score ?? 0}%` }} />
    </div>
  )
}
