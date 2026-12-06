import type { ReactElement } from 'react'
import type { ParseError } from '../../core/spintax'
import type { SpinStats } from '../../core/spintax'
import { formatUsd } from '../../core/ai/models'
import { formatCount } from '../lib/text'

interface Props {
  stats: SpinStats
  errors: ParseError[]
  fileName: string
  dirty: boolean
  fastSpinCount: number | null
  /** what AI has cost this month, and the limit (0 = none); null when AI is not set up */
  aiSpend: { spent: number; limit: number } | null
  onJump(pos: number): void
}

export function StatusBar({
  stats,
  errors,
  fileName,
  dirty,
  fastSpinCount,
  aiSpend,
  onJump
}: Props): ReactElement {
  const bad = errors.filter((e) => e.severity === 'error')
  const first = bad[0] ?? errors[0]
  return (
    <div className="statusbar" role="status">
      <span className="file" title={fileName}>
        {fileName}
        {dirty ? ' •' : ''}
      </span>
      <span title="Words in the original text">{stats.words.toLocaleString()} words</span>
      <span title="Share of the original words that sit inside a spin">
        {stats.rewrittenPercent}% rewritten
      </span>
      <span>
        {stats.spinGroups.toLocaleString()} spin{stats.spinGroups === 1 ? '' : 's'}
      </span>
      <span title="Different articles that can be made from this text">
        {formatCount(stats.variants)} version{stats.variants === 1n ? '' : 's'}
      </span>
      {fastSpinCount !== null && <span>{fastSpinCount.toLocaleString()} words to spin</span>}
      {aiSpend && (
        <span
          className={
            aiSpend.limit > 0 && aiSpend.spent >= aiSpend.limit * 0.9 ? 'ai-spend near' : 'ai-spend'
          }
          title="What the AI features have cost this month (your monthly limit is set in AI settings)"
        >
          AI {formatUsd(aiSpend.spent)}
          {aiSpend.limit > 0 ? ` of ${formatUsd(aiSpend.limit)}` : ''} this month
        </span>
      )}
      {first && (
        <button className="link err" onClick={() => onJump(first.pos)} title={first.message}>
          ⚠ {errors.length} spin problem{errors.length === 1 ? '' : 's'}: {first.message}
        </button>
      )}
    </div>
  )
}
