import { useMemo, useState, type ReactElement } from 'react'
import { estimateCost, estimateTokens } from '../../core/ai/estimate'
import { EDIT_LABELS, type EditAction } from '../../core/ai/prompts'
import { stripSpins } from '../../core/spintax/convert'
import { changedPercent, wordDiff } from '../../core/text/diff'
import type { AiStatus, EditResult } from '../../shared/api'
import { AiErrorNote, CostLine, DiffView, EstimateLine } from '../components/AiBits'
import { Modal } from '../components/Modal'
import { useJob } from '../lib/useJob'

interface Props {
  selection: { from: number; to: number; text: string }
  projectId: number
  status: AiStatus | null
  /** replace the selection with the new text */
  onApply(from: number, to: number, text: string): void
  onSettings(): void
  onSpent(): void
  onClose(): void
}

const ACTIONS: EditAction[] = ['paraphrase', 'simplify', 'expand', 'shorten', 'tone']

export function AiEditDialog({
  selection,
  projectId,
  status,
  onApply,
  onSettings,
  onSpent,
  onClose
}: Props): ReactElement {
  const [action, setAction] = useState<EditAction>('paraphrase')
  const [tone, setTone] = useState('friendly')
  const job = useJob<EditResult>(onSpent)

  const hasSpins = useMemo(
    () => stripSpins(selection.text, 'first') !== selection.text,
    [selection.text]
  )
  const estimate = useMemo(() => {
    const t = estimateTokens(selection.text)
    return estimateCost([
      {
        model: status?.settings.qualityModel ?? 'claude-sonnet-5-5',
        inputTokens: t + 250,
        outputTokens: Math.round(t * (action === 'expand' ? 1.6 : 1))
      }
    ])
  }, [selection.text, action, status])

  const run = (): void => {
    void job.run((requestId) =>
      window.mw.aiEdit({
        requestId,
        projectId,
        text: selection.text,
        action,
        tone: action === 'tone' ? tone : undefined
      })
    )
  }

  const r = job.result
  const changed = r ? changedPercent(wordDiff(r.original, r.result)) : 0

  return (
    <Modal
      title="AI edit"
      onClose={onClose}
      wide
      footer={
        <>
          {job.running ? (
            <button onClick={job.cancel}>Cancel</button>
          ) : r ? (
            <>
              <button
                className="primary"
                onClick={() => onApply(selection.from, selection.to, r.result)}
              >
                Accept
              </button>
              <button onClick={run}>Try again</button>
            </>
          ) : (
            <button className="primary" onClick={run} disabled={!status?.ready}>
              Rewrite
            </button>
          )}
          <button onClick={onClose}>{r ? 'Reject' : 'Close'}</button>
        </>
      }
    >
      <p className="muted">
        The AI rewrites the selected text; you see exactly what changes before anything is touched.
        Protected words are kept.
      </p>
      <div className="form two">
        <label>
          What to do
          <select
            value={action}
            onChange={(e) => setAction(e.target.value as EditAction)}
            disabled={job.running}
          >
            {ACTIONS.map((a) => (
              <option key={a} value={a}>
                {EDIT_LABELS[a]}
              </option>
            ))}
          </select>
        </label>
        {action === 'tone' && (
          <label>
            Tone
            <input
              value={tone}
              onChange={(e) => setTone(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="friendly, formal, playful…"
              disabled={job.running}
            />
          </label>
        )}
      </div>
      {hasSpins && (
        <p className="warn small">
          The selection contains spins. The AI works on the first option of each, and the result
          replaces them.
        </p>
      )}
      {!r && !job.running && <EstimateLine range={estimate} />}
      {!status?.ready && (
        <div className="ai-error">
          <span>Add an API key for your chosen AI model first.</span>
          <button onClick={onSettings}>Open AI settings</button>
        </div>
      )}
      <AiErrorNote error={job.error} onSettings={onSettings} />

      {job.running && (
        <div className="stream-box" aria-live="polite">
          <h4>The AI is writing…</h4>
          <div>{job.streamText.replace(/<\/?result>/g, '') || '…'}</div>
        </div>
      )}

      {r && (
        <>
          <p className="muted">
            {changed}% of the words changed
            {r.warnings.length > 0 && <span className="warn-text"> · {r.warnings.join(' ')}</span>}
          </p>
          <DiffView before={r.original} after={r.result} />
          <CostLine usd={r.costUsd} />
        </>
      )}
    </Modal>
  )
}
