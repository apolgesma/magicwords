import { useMemo, useState, type ReactElement } from 'react'
import { applyPlan } from '../../core/ai/spinPlan'
import { estimateCost, estimateTokens } from '../../core/ai/estimate'
import { STRENGTH_LABELS, type SpinStrength } from '../../core/ai/prompts'
import { countWords } from '../../core/spintax'
import type { AiStatus, SpinResult } from '../../shared/api'
import { AiErrorNote, CostLine, EstimateLine } from '../components/AiBits'
import { Modal } from '../components/Modal'
import { useJob } from '../lib/useJob'

interface Props {
  /** the part of the article to spin: the selection, or all of it */
  scope: { from: number; to: number; text: string; whole: boolean }
  projectId: number
  status: AiStatus | null
  onApply(from: number, to: number, text: string, spins: number): void
  onSettings(): void
  onSpent(): void
  onClose(): void
}

const SKIP_TEXT: Record<string, string> = {
  'not-found': 'phrase not found in the text',
  protected: 'would change a protected word',
  'no-alternatives': 'no usable alternatives',
  'unsafe-text': 'contains characters that cannot be spun'
}

export function AiSpinDialog({
  scope,
  projectId,
  status,
  onApply,
  onSettings,
  onSpent,
  onClose
}: Props): ReactElement {
  const [strength, setStrength] = useState<SpinStrength>('medium')
  const [accepted, setAccepted] = useState<Set<number>>(new Set())
  const job = useJob<SpinResult>(onSpent)

  const words = useMemo(() => countWords(scope.text), [scope.text])
  const estimate = useMemo(() => {
    const pieces = Math.max(1, Math.ceil(words / 900))
    const t = estimateTokens(scope.text)
    return estimateCost([
      {
        model: status?.settings.qualityModel ?? 'claude-sonnet-5-5',
        inputTokens: t + 400 * pieces,
        outputTokens: Math.min(30000, 250 + Math.round(words * 0.9))
      }
    ])
  }, [scope.text, words, status])

  const run = async (): Promise<void> => {
    const r = await job.run((requestId) =>
      window.mw.aiSpin({ requestId, projectId, text: scope.text, strength })
    )
    if (r) setAccepted(new Set(r.plan.spins.map((s) => s.id)))
  }

  const r = job.result
  const toggle = (id: number): void =>
    setAccepted((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const skippedByReason = useMemo(() => {
    const m = new Map<string, number>()
    for (const s of r?.plan.skipped ?? []) m.set(s.reason, (m.get(s.reason) ?? 0) + 1)
    return [...m.entries()]
  }, [r])

  return (
    <Modal
      title={scope.whole ? 'AI spin: whole article' : 'AI spin: selection'}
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
                disabled={accepted.size === 0}
                onClick={() =>
                  onApply(
                    scope.from,
                    scope.to,
                    applyPlan(scope.text, r.plan, accepted),
                    accepted.size
                  )
                }
              >
                Apply {accepted.size} spin{accepted.size === 1 ? '' : 's'}
              </button>
              <button onClick={() => void run()}>Ask again</button>
            </>
          ) : (
            <button className="primary" onClick={() => void run()} disabled={!status?.ready}>
              Suggest spins
            </button>
          )}
          <button onClick={onClose}>{r ? 'Discard' : 'Close'}</button>
        </>
      }
    >
      <p className="muted">
        The AI suggests alternatives for phrases in your text. It never rewrites the article: your
        wording stays the first option of every spin, and protected words are left alone. Untick any
        you do not want.
      </p>
      <div className="form">
        <label>
          How many spins
          <select
            value={strength}
            onChange={(e) => setStrength(e.target.value as SpinStrength)}
            disabled={job.running}
          >
            {(Object.keys(STRENGTH_LABELS) as SpinStrength[]).map((s) => (
              <option key={s} value={s}>
                {STRENGTH_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="muted small">
        {scope.whole ? 'The whole article' : 'The selected text'}: {words.toLocaleString()} words.
      </p>
      {!r && !job.running && <EstimateLine range={estimate} />}
      {!status?.ready && (
        <div className="ai-error">
          <span>Add an API key for your chosen AI model first.</span>
          <button onClick={onSettings}>Open AI settings</button>
        </div>
      )}
      <AiErrorNote error={job.error} onSettings={onSettings} />

      {job.running && (
        <>
          <div
            className="progress"
            role="progressbar"
            aria-valuenow={
              job.progress ? Math.round((job.progress.done / job.progress.total) * 100) : 0
            }
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              style={{
                width: `${job.progress ? (job.progress.done / Math.max(1, job.progress.total)) * 100 : 5}%`
              }}
            />
          </div>
          <p className="muted">
            Asking the AI
            {job.progress && job.progress.total > 1
              ? ` (part ${Math.min(job.progress.done + 1, job.progress.total)} of ${job.progress.total})`
              : ''}
            …
          </p>
        </>
      )}

      {r && (
        <>
          <div className="row between">
            <p className="muted">
              {r.plan.spins.length} suggestion{r.plan.spins.length === 1 ? '' : 's'}
              {r.plan.skipped.length > 0 &&
                ` · ${r.plan.skipped.length} skipped (${skippedByReason.map(([k, n]) => `${n} ${SKIP_TEXT[k] ?? k}`).join(', ')})`}
              {r.failedChunks > 0 &&
                ` · ${r.failedChunks} of ${r.chunks} parts got no usable answer`}
            </p>
            <span>
              <button
                className="link"
                onClick={() => setAccepted(new Set(r.plan.spins.map((s) => s.id)))}
              >
                all
              </button>
              <button className="link" onClick={() => setAccepted(new Set())}>
                none
              </button>
            </span>
          </div>
          {r.plan.spins.length === 0 && (
            <p className="warn">
              Nothing could be spun safely. Try a different strength, or ask again.
            </p>
          )}
          <div className="spin-list">
            {r.plan.spins.map((s) => (
              <label key={s.id} className={`spin-row${accepted.has(s.id) ? ' on' : ''}`}>
                <input type="checkbox" checked={accepted.has(s.id)} onChange={() => toggle(s.id)} />
                <span className="spin-orig">{s.original}</span>
                <span className="spin-arrow" aria-hidden>
                  →
                </span>
                <span className="spin-alts">{s.alternatives.join('  |  ')}</span>
              </label>
            ))}
          </div>
          <CostLine usd={r.costUsd} />
        </>
      )}
    </Modal>
  )
}
