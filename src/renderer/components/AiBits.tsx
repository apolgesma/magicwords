import type { ReactElement } from 'react'
import type { CostRange } from '../../core/ai/estimate'
import { formatUsd } from '../../core/ai/models'
import { wordDiff } from '../../core/text/diff'
import type { PageError } from '../../shared/aiError'

/** Errors where changing a setting (the key, the limit) is the fix. */
const SETTINGS_CODES = new Set(['no-key', 'auth', 'billing', 'spend-limit', 'key'])

export function AiErrorNote({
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
        <button onClick={onSettings}>Open AI settings</button>
      )}
    </div>
  )
}

/** "About $0.04 (at most $0.11)" */
export function EstimateLine({
  range,
  label = 'Estimated cost'
}: {
  range: CostRange
  label?: string
}): ReactElement {
  return (
    <p
      className="estimate"
      title="A guess made before anything is sent. The real cost is shown afterwards."
    >
      {label}: about <strong>{formatUsd(range.expected)}</strong>{' '}
      <span className="muted">(up to {formatUsd(range.high)})</span>
    </p>
  )
}

export function CostLine({ usd }: { usd: number | undefined }): ReactElement | null {
  if (usd === undefined) return null
  return <p className="muted small">This cost {formatUsd(usd)}.</p>
}

/** Before and after, with the changed words marked. */
export function DiffView({ before, after }: { before: string; after: string }): ReactElement {
  const ops = wordDiff(before, after)
  return (
    <div className="diff-pair">
      <div>
        <h4>Before</h4>
        <div className="diff-box">
          {ops
            .filter((o) => o.type !== 'add')
            .map((o, i) =>
              o.type === 'del' ? <del key={i}>{o.text}</del> : <span key={i}>{o.text}</span>
            )}
        </div>
      </div>
      <div>
        <h4>After</h4>
        <div className="diff-box">
          {ops
            .filter((o) => o.type !== 'del')
            .map((o, i) =>
              o.type === 'add' ? <ins key={i}>{o.text}</ins> : <span key={i}>{o.text}</span>
            )}
        </div>
      </div>
    </div>
  )
}
