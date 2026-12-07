import type { ReactElement } from 'react'
import { formatUsd } from '../../core/ai/models'

interface Props {
  /** words in the article */
  words: number
  fileName: string
  dirty: boolean
  /** what AI has cost this month, and the limit (0 = none); null when AI is not set up */
  aiSpend: { spent: number; limit: number } | null
}

/** reading time at about 230 words a minute */
const readingMinutes = (words: number): number => Math.max(1, Math.round(words / 230))

export function StatusBar({ words, fileName, dirty, aiSpend }: Props): ReactElement {
  return (
    <div className="statusbar" role="status">
      <span className="file" title={fileName}>
        {fileName}
        {dirty ? ' •' : ''}
      </span>
      <span title="Words in the article">{words.toLocaleString()} words</span>
      {words > 0 && (
        <span title="At about 230 words a minute">{readingMinutes(words)} min read</span>
      )}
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
    </div>
  )
}
