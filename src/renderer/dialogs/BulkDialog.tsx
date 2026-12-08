import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { MAX_BULK, parseBulkInput } from '../../core/ai/bulkInput'
import { estimateArticle, estimateTokens, sectionsForWords } from '../../core/ai/estimate'
import { joinInstructions, MAX_INSTRUCTIONS } from '../../core/ai/prompts'
import { formatUsd } from '../../core/ai/models'
import { formatSections, type ArticleFormat } from '../../core/formats'
import { FormatSelect } from '../components/FormatSelect'
import { InstructionsField } from '../components/InstructionsField'
import { readIpcError } from '../../shared/aiError'
import { PROVIDER_NAMES } from '../../core/checks/types'
import type { AiStatus, BulkState, CheckEstimate, ChecksStatus } from '../../shared/api'
import { AiErrorNote } from '../components/AiBits'
import { Modal } from '../components/Modal'

interface Props {
  projectId: number
  projectName: string
  status: AiStatus | null
  checksStatus: ChecksStatus | null
  onChecksSettings(): void
  onOpenArticle(id: number): void
  /** the library gained articles */
  onChanged(): void
  onSettings(): void
  onSpent(): void
  onClose(): void
}

const LENGTHS = [600, 1000, 1500, 2000]

const clip = (s: string, n: number): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}
const STATUS_TEXT = {
  queued: 'Waiting',
  writing: 'Writing',
  checking: 'Checking',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled'
} as const
const PHASE_TEXT = {
  idle: 'Not started',
  running: 'Running',
  paused: 'Paused (after the current article)',
  stopped: 'Stopped',
  finished: 'Finished'
} as const

export function BulkDialog({
  projectId,
  projectName,
  status,
  checksStatus,
  onChecksSettings,
  onOpenArticle,
  onChanged,
  onSettings,
  onSpent,
  onClose
}: Props): ReactElement {
  const [text, setText] = useState('')
  const [audience, setAudience] = useState('')
  const [tone, setTone] = useState('friendly and clear')
  const [words, setWords] = useState(1000)
  const [format, setFormat] = useState<ArticleFormat | ''>('')
  const [budget, setBudget] = useState('')
  const [instructions, setInstructions] = useState('')
  /** the default saved prompt is filled in once, when the window opens */
  const [defaultLoaded, setDefaultLoaded] = useState(false)
  const [state, setState] = useState<BulkState | null>(null)
  const [setup, setSetup] = useState(true)
  const [paidPlag, setPaidPlag] = useState(false)
  const [paidDet, setPaidDet] = useState(false)
  const [paidEst, setPaidEst] = useState<{
    plagiarism: CheckEstimate | null
    detect: CheckEstimate | null
  }>({ plagiarism: null, detect: null })
  const [error, setError] = useState<{ code: string; message: string } | null>(null)

  // follow the run, and pick up one that was already going when the window was opened
  useEffect(() => {
    let last = ''
    const apply = (s: BulkState): void => {
      setState(s)
      const sig = s.items.map((i) => i.status).join()
      if (sig !== last) {
        last = sig
        onChanged()
        onSpent()
      }
    }
    void window.mw.bulkState().then((s) => {
      apply(s)
      if (s.phase !== 'idle') setSetup(false)
    })
    return window.mw.onBulkUpdate(apply)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const parsed = useMemo(() => parseBulkInput(text), [text])
  const ownCount = parsed.items.filter((i) => i.instructions).length
  const models = status?.settings
  const estimate = useMemo(() => {
    let expected = 0
    let high = 0
    for (const item of parsed.items) {
      const w = item.words ?? words
      const own = joinInstructions(instructions, item.instructions)
      const e = estimateArticle(
        {
          words: w,
          sections: formatSections(item.format ?? format, sectionsForWords(w)),
          extraInputTokens: own ? estimateTokens(own) + 40 : 0
        },
        {
          quality: models?.qualityModel ?? 'claude-sonnet-5-5',
          fast: models?.fastModel ?? 'claude-haiku-5-5'
        }
      )
      expected += e.expected
      high += e.high
    }
    return { expected, high }
  }, [parsed.items, words, format, models, instructions])

  // what the optional paid checks would cost for one article of this length
  const plagProvider = checksStatus?.settings.plagiarismProvider
  const detProvider = checksStatus?.settings.detectProvider
  useEffect(() => {
    if (!checksStatus) return
    let live = true
    void Promise.all([
      window.mw.checksEstimate('plagiarism', words),
      window.mw.checksEstimate('detect', words)
    ]).then(([plagiarism, detect]) => {
      if (live) setPaidEst({ plagiarism, detect })
    })
    return () => {
      live = false
    }
  }, [checksStatus, words, plagProvider, detProvider])

  const call = async (fn: () => Promise<BulkState>): Promise<void> => {
    setError(null)
    try {
      setState(await fn())
    } catch (e) {
      setError(readIpcError(e))
    }
  }

  const start = async (): Promise<void> => {
    const max = Number(budget)
    await call(() =>
      window.mw.bulkStart({
        items: parsed.items,
        defaults: {
          audience: audience.trim(),
          tone: tone.trim(),
          words,
          format: format || undefined,
          instructions: instructions.trim() || undefined
        },
        projectId,
        maxCostUsd: Number.isFinite(max) && max > 0 ? max : 0,
        paid: { plagiarism: paidPlag, detect: paidDet }
      })
    )
    setSetup(false)
  }

  const importCsv = async (): Promise<void> => {
    const f = await window.mw.openCsvDialog()
    if (f) setText((t) => (t.trim() ? `${t.trim()}\n${f.text}` : f.text))
  }

  const running = state?.phase === 'running' || state?.phase === 'paused'
  const items = state?.items ?? []
  const done = items.filter((i) => i.status === 'done').length
  const failed = items.filter((i) => i.status === 'failed').length
  const flagged = items.filter((i) => i.status === 'done' && i.flags.length > 0).length
  const finished = items.filter((i) => ['done', 'failed', 'cancelled'].includes(i.status)).length

  return (
    <Modal
      title="Bulk article generator"
      onClose={onClose}
      wide
      footer={
        <>
          {setup && !running && (
            <button
              className="primary"
              onClick={() => void start()}
              disabled={parsed.items.length === 0 || !status?.ready}
            >
              Write {parsed.items.length || ''} article{parsed.items.length === 1 ? '' : 's'}
            </button>
          )}
          {!setup && state?.phase === 'running' && (
            <button onClick={() => void call(window.mw.bulkPause)}>Pause</button>
          )}
          {!setup && state?.phase === 'paused' && (
            <button className="primary" onClick={() => void call(window.mw.bulkResume)}>
              Resume
            </button>
          )}
          {!setup && state?.phase === 'stopped' && items.some((i) => i.status === 'queued') && (
            <button className="primary" onClick={() => void call(window.mw.bulkResume)}>
              Continue
            </button>
          )}
          {!setup && running && (
            <button
              className="danger"
              onClick={() => {
                if (confirm('Stop the run? Articles already written stay in your library.'))
                  void call(window.mw.bulkCancel)
              }}
            >
              Cancel run
            </button>
          )}
          {!setup && !running && failed > 0 && (
            <button onClick={() => void call(window.mw.bulkRetryFailed)}>
              Retry {failed} failed
            </button>
          )}
          {!setup && !running && <button onClick={() => setSetup(true)}>New run</button>}
          <button onClick={onClose}>Close</button>
        </>
      }
    >
      {!status?.ready && (
        <div className="ai-error">
          <span>Add an API key for your chosen AI model to write articles.</span>
          <button onClick={onSettings}>Open AI settings</button>
        </div>
      )}
      <AiErrorNote error={error} onSettings={onSettings} />

      {setup && (
        <>
          <p className="muted">
            Writes one article per keyword and saves each in <strong>{projectName}</strong>. At most{' '}
            {MAX_BULK} per run, so the cost and the quality stay in your hands. Every article is
            checked automatically (SEO, AI-search readiness, similarity to the others) and flagged
            if it needs a look.
          </p>
          <label className="field">
            Keywords{' '}
            <small>
              (one per line, or a CSV with a "keyword" column and optional audience, tone, words,
              format, instructions)
            </small>
            <textarea
              rows={7}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder={'herbal tea benefits\nhow to brew green tea\nbest tea for sleep'}
              aria-label="Keywords"
            />
          </label>
          <div className="row">
            <button onClick={() => void importCsv()}>Import a CSV file…</button>
            <span className={parsed.overCap ? 'warn-text' : 'muted'}>
              {parsed.items.length} keyword{parsed.items.length === 1 ? '' : 's'}
              {parsed.overCap > 0 &&
                ` (${parsed.overCap} more than the limit of ${MAX_BULK} were left out)`}
              {parsed.ignored.duplicate > 0 &&
                ` · ${parsed.ignored.duplicate} duplicate${parsed.ignored.duplicate === 1 ? '' : 's'} ignored`}
              {ownCount > 0 &&
                ` · ${ownCount} with ${ownCount === 1 ? 'its' : 'their'} own instructions`}
            </span>
            {parsed.longInstructions > 0 && (
              <span className="warn-text">
                {parsed.longInstructions} row{parsed.longInstructions === 1 ? '' : 's'} had
                instructions over {MAX_INSTRUCTIONS.toLocaleString()} characters: they were cut.
              </span>
            )}
          </div>
          <div className="form two">
            <label>
              Who are they for?
              <input
                value={audience}
                onChange={(e) => setAudience(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </label>
            <label>
              Tone
              <input
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </label>
            <label>
              Length
              <select value={words} onChange={(e) => setWords(Number(e.target.value))}>
                {LENGTHS.map((n) => (
                  <option key={n} value={n}>
                    about {n.toLocaleString()} words
                  </option>
                ))}
              </select>
            </label>
            <label>
              Format <small>(for rows with no format column)</small>
              <FormatSelect value={format} onChange={setFormat} aria-label="Format" />
            </label>
            <label>
              Stop if this run costs more than <small>($, optional)</small>
              <input
                type="number"
                min={0}
                step={0.5}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder={
                  estimate.high > 0
                    ? `suggested: ${(Math.ceil(estimate.high * 2) / 2).toFixed(2)}`
                    : ''
                }
              />
            </label>
          </div>
          <InstructionsField
            value={instructions}
            onChange={setInstructions}
            useDefault={!defaultLoaded}
            onLoaded={() => setDefaultLoaded(true)}
            hint='Added to every article in the run. A CSV "instructions" column adds more for its own keyword.'
            placeholder="For example: Use British spelling. End every article with a short call to visit our shop."
          />
          <fieldset className="paid-opt">
            <legend>Paid checks on every article (off by default)</legend>
            {(
              [
                ['plagiarism', 'Web plagiarism', paidPlag, setPaidPlag, plagProvider],
                ['detect', 'AI detection', paidDet, setPaidDet, detProvider]
              ] as const
            ).map(([kind, label, on, setOn, provider]) => {
              const e = paidEst[kind]
              const n = parsed.items.length
              const total = !e
                ? ''
                : e.usd !== null && e.usd > 0
                  ? `about $${(e.usd * n).toFixed(2)} or a little more for ${n}`
                  : e.credits !== null
                    ? `about ${e.credits * n} credits for ${n}`
                    : e.usd === 0
                      ? 'free (test mode)'
                      : 'priced by your plan'
              return (
                <label key={kind} className="check-row">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={(ev) => setOn(ev.target.checked)}
                    aria-label={`${label} on every article`}
                  />
                  {label}
                  {provider ? ` (${PROVIDER_NAMES[provider]})` : ''}: {total}
                </label>
              )
            })}
            <p className="muted small">
              These cost money for every article and are never retried if they fail. Results are
              saved with each article.{' '}
              <button className="link" onClick={onChecksSettings}>
                Paid checks settings
              </button>
            </p>
          </fieldset>
          {parsed.items.length > 0 && (
            <p className="estimate">
              Estimated cost for {parsed.items.length} article{parsed.items.length === 1 ? '' : 's'}
              : about <strong>{formatUsd(estimate.expected)}</strong>{' '}
              <span className="muted">
                (up to {formatUsd(estimate.high)}). Your monthly limit also applies.
              </span>
            </p>
          )}
        </>
      )}

      {!setup && state && (
        <>
          <div className="row between">
            <strong>
              {PHASE_TEXT[state.phase]} · {finished} of {items.length}
            </strong>
            <span className="muted">
              {done} done{failed > 0 ? ` · ${failed} failed` : ''}
              {flagged > 0 ? ` · ${flagged} to review` : ''} · {formatUsd(state.costUsd)}
              {state.maxCostUsd > 0 ? ` of ${formatUsd(state.maxCostUsd)}` : ''}
            </span>
          </div>
          <div
            className="progress"
            role="progressbar"
            aria-valuenow={items.length ? Math.round((finished / items.length) * 100) : 0}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div style={{ width: `${items.length ? (finished / items.length) * 100 : 0}%` }} />
          </div>
          {state.stopReason && <p className="warn">Stopped: {state.stopReason}</p>}
          {(state.instructions || items.some((i) => i.instructions)) && (
            <p className="muted small run-instructions" title={state.instructions}>
              Custom instructions:{' '}
              {state.instructions ? `"${clip(state.instructions, 140)}"` : 'none for the run'}
              {items.some((i) => i.instructions) && `, plus their own for the keywords marked ✎`}
            </p>
          )}
          <p className="muted small">
            You can close this window; the run keeps going and the articles appear in your library.
          </p>
          <div className="table-wrap tall">
            <table className="bulk-table">
              <thead>
                <tr>
                  <th>Keyword</th>
                  <th>Status</th>
                  <th>Words</th>
                  <th title="SEO score">SEO</th>
                  <th title="AI-search readiness">AI</th>
                  {(state.paid.plagiarism || state.paid.detect) && (
                    <>
                      {state.paid.plagiarism && <th title="Share found on the web">Web %</th>}
                      {state.paid.detect && (
                        <th title="Share of sentences an AI detector flags">AI-det %</th>
                      )}
                    </>
                  )}
                  <th>Review</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.index} className={`bulk-${i.status}`}>
                    <td>
                      {i.status === 'done' && i.articleId ? (
                        <button
                          className="link"
                          onClick={() => onOpenArticle(i.articleId as number)}
                          title={i.title}
                        >
                          {i.keyword}
                        </button>
                      ) : (
                        i.keyword
                      )}
                      {i.instructions && (
                        <span
                          className="muted own-instructions"
                          title={`Own instructions: ${i.instructions}`}
                          aria-label="Has its own instructions"
                        >
                          {' '}
                          ✎
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={`pill st-${i.status}`}>{STATUS_TEXT[i.status]}</span>{' '}
                      <span className="muted small">{i.error ?? i.step}</span>
                    </td>
                    <td>{i.words ?? ''}</td>
                    <td>{i.seo ?? ''}</td>
                    <td>{i.geo ?? ''}</td>
                    {state.paid.plagiarism && <td>{i.webMatch ?? ''}</td>}
                    {state.paid.detect && <td>{i.aiFlagged ?? ''}</td>}
                    <td>
                      {i.flags.length > 0 && (
                        <ul className="flags">
                          {i.flags.map((f) => (
                            <li key={f}>⚑ {f}</li>
                          ))}
                        </ul>
                      )}
                      {i.status === 'done' && i.flags.length === 0 && (
                        <span className="muted">✓ looks fine</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  )
}
