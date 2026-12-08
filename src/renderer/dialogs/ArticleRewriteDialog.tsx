import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { chunkText } from '../../core/ai/chunk'
import { estimateCost, estimateTokens } from '../../core/ai/estimate'
import { EDIT_LABELS, type EditAction } from '../../core/ai/prompts'
import { assembleRewrite, usableParts } from '../../core/ai/rewrite'
import { uniqueness } from '../../core/seo/uniqueness'
import type { AiStatus, ArticleRewriteResult } from '../../shared/api'
import {
  AiErrorNote,
  compareTexts,
  CostLine,
  DiffView,
  EstimateLine,
  FormattedText
} from '../components/AiBits'
import { InstructionsField } from '../components/InstructionsField'
import { Modal } from '../components/Modal'
import { useJob } from '../lib/useJob'

interface Props {
  /** the whole article as it is in the editor */
  text: string
  projectId: number
  /** the article is saved in the library, so the original can be kept as a version */
  saved: boolean
  status: AiStatus | null
  /** put the new article in the editor; `parts` is how many parts were accepted */
  onApply(sent: string, next: string, parts: number): void
  onSettings(): void
  onSpent(): void
  onClose(): void
}

const ACTIONS: EditAction[] = ['paraphrase', 'simplify', 'expand', 'shorten', 'tone']

/** the same size the main process uses (REWRITE_PART_WORDS), for the cost estimate */
const PART_WORDS = 500

export function ArticleRewriteDialog({
  text,
  projectId,
  saved,
  status,
  onApply,
  onSettings,
  onSpent,
  onClose
}: Props): ReactElement {
  const [action, setAction] = useState<EditAction>('paraphrase')
  const [tone, setTone] = useState('friendly')
  const [instructions, setInstructions] = useState('')
  /** the default saved prompt is filled in once, when the dialog opens */
  const [defaultLoaded, setDefaultLoaded] = useState(false)
  const [accepted, setAccepted] = useState<Set<number>>(new Set())
  const job = useJob<ArticleRewriteResult>(onSpent)
  const r = job.result

  useEffect(() => {
    setAccepted(r ? usableParts(r.parts) : new Set())
  }, [r])

  const estimate = useMemo(() => {
    const model = status?.settings.qualityModel ?? 'claude-sonnet-5-5'
    const extra = instructions.trim() ? estimateTokens(instructions.trim()) + 40 : 0
    return estimateCost(
      chunkText(text, PART_WORDS).map((c) => {
        const t = estimateTokens(c.text)
        return {
          model,
          inputTokens: t + 250 + extra,
          outputTokens: Math.round(t * (action === 'expand' ? 1.6 : 1))
        }
      })
    )
  }, [text, action, status, instructions])

  const run = (): void => {
    void job.run((requestId) =>
      window.mw.aiRewriteArticle({
        requestId,
        projectId,
        text,
        action,
        tone: action === 'tone' ? tone : undefined,
        instructions: instructions.trim() || undefined
      })
    )
  }

  const next = useMemo(
    () => (r ? assembleRewrite(text, r.parts, accepted) : text),
    [r, text, accepted]
  )
  const newWording = useMemo(() => (r ? uniqueness(next, text) : 0), [r, next, text])

  const toggle = (i: number): void =>
    setAccepted((s) => {
      const n = new Set(s)
      if (n.has(i)) n.delete(i)
      else n.add(i)
      return n
    })

  const usable = r ? r.parts.filter((p) => p.result !== null).length : 0

  return (
    <Modal
      title="Rewrite article"
      onClose={onClose}
      wide
      footer={
        <>
          {job.running ? (
            <button onClick={job.cancel}>Stop</button>
          ) : r ? (
            <>
              <button
                className="primary"
                disabled={accepted.size === 0}
                onClick={() => onApply(text, next, accepted.size)}
              >
                Use{' '}
                {accepted.size === usable ? 'the rewrite' : `${accepted.size} of ${usable} parts`}
              </button>
              <button onClick={run}>Try again</button>
            </>
          ) : (
            <button className="primary" onClick={run} disabled={!status?.ready}>
              Rewrite
            </button>
          )}
          <button onClick={onClose}>{r ? 'Discard' : 'Close'}</button>
        </>
      }
    >
      <p className="muted">
        The AI rewrites the whole article, part by part. You see every part before and after and
        choose which to keep; nothing changes until you press Use. Words on the Keep exact list are
        kept.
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
      {!r && (
        <InstructionsField
          value={instructions}
          onChange={setInstructions}
          useDefault={!defaultLoaded}
          onLoaded={() => setDefaultLoaded(true)}
          disabled={job.running}
          hint="Sent with every part of the article. Names, numbers and the Keep exact words are still kept."
          placeholder={
            'For example: Use British spelling. Write for small business owners. Keep the headings as they are.'
          }
        />
      )}
      {!r && !job.running && <EstimateLine range={estimate} />}
      {!r && !job.running && (
        <p className="muted small">
          {saved
            ? 'The article as it is now is kept as a version in the library, so you can go back to it.'
            : 'Tip: save the article in the library first to keep the original as a version. Ctrl+Z also undoes the rewrite.'}
        </p>
      )}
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
          <div className="stream-box" aria-live="polite">
            <h4>
              The AI is writing
              {job.progress && job.progress.total > 1
                ? ` part ${Math.min(job.progress.done + 1, job.progress.total)} of ${job.progress.total}`
                : ''}
              …
            </h4>
            <div>{job.streamText.replace(/<\/?result>/g, '') || '…'}</div>
          </div>
        </>
      )}

      {r && (
        <>
          <p className="rewrite-score">
            <strong>{Math.round(newWording)}%</strong> of the wording is new
            <span className="muted">
              {' '}
              · {accepted.size} of {r.parts.length} part{r.parts.length === 1 ? '' : 's'} used
            </span>
          </p>
          {r.stopped && (
            <p className="warn small">
              The job stopped before the end. The parts that were finished are below.
            </p>
          )}
          <div className="rewrite-parts">
            {r.parts.map((p, i) => (
              <section key={i} className={`rewrite-part${accepted.has(i) ? ' on' : ''}`}>
                <div className="row between">
                  <h4>Part {i + 1}</h4>
                  {p.result !== null ? (
                    <label className="check">
                      <input type="checkbox" checked={accepted.has(i)} onChange={() => toggle(i)} />{' '}
                      Use this part{' '}
                      <span className="muted">
                        ({compareTexts(p.original, p.result).changedPercent}% of the words changed)
                      </span>
                    </label>
                  ) : (
                    <span className="warn-text small">{p.problem ?? 'Not rewritten.'}</span>
                  )}
                </div>
                {p.result !== null ? (
                  <DiffView before={p.original} after={p.result} />
                ) : (
                  <div className="diff-box doc-diff muted">
                    <FormattedText blocks={compareTexts(p.original, p.original).before} />
                  </div>
                )}
                {p.warnings.length > 0 && <p className="warn-text small">{p.warnings.join(' ')}</p>}
              </section>
            ))}
          </div>
          <CostLine usd={r.costUsd} />
        </>
      )}
    </Modal>
  )
}
