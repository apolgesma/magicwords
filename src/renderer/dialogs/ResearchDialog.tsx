import { useMemo, useState, type ReactElement } from 'react'
import { estimateCost } from '../../core/ai/estimate'
import { formatUsd } from '../../core/ai/models'
import type { AiStatus, ResearchResult } from '../../shared/api'
import { AiErrorNote, CostLine } from '../components/AiBits'
import { Modal } from '../components/Modal'
import { useJob } from '../lib/useJob'

interface Props {
  projectId: number
  status: AiStatus | null
  main: string
  secondary: string[]
  onSetMain(keyword: string): void
  onAddSecondary(keyword: string): void
  onSettings(): void
  onSpent(): void
  onClose(): void
}

const INTENT_TEXT = {
  informational: 'wants to learn',
  commercial: 'comparing options',
  transactional: 'ready to buy',
  navigational: 'looking for a site'
} as const

export function ResearchDialog({
  projectId,
  status,
  main,
  secondary,
  onSetMain,
  onAddSecondary,
  onSettings,
  onSpent,
  onClose
}: Props): ReactElement {
  const [seed, setSeed] = useState(main)
  const [audience, setAudience] = useState('')
  const [justAdded, setJustAdded] = useState<Set<string>>(new Set())
  const job = useJob<ResearchResult & { costUsd: number }>(onSpent)
  const have = useMemo(
    () => new Set([main, ...secondary, ...justAdded].map((k) => k.toLowerCase())),
    [main, secondary, justAdded]
  )

  const estimate = estimateCost([
    {
      model: status?.settings.fastModel ?? 'claude-haiku-5-5',
      inputTokens: 600,
      outputTokens: 1500
    }
  ])
  const run = (): void => {
    if (!seed.trim()) return
    void job.run((requestId) =>
      window.mw.aiResearch({
        requestId,
        projectId,
        seed: seed.trim(),
        audience: audience.trim() || undefined,
        existing: [main, ...secondary].filter(Boolean)
      })
    )
  }
  const add = (k: string): void => {
    onAddSecondary(k)
    setJustAdded((s) => new Set(s).add(k))
  }

  const Chip = ({ k }: { k: string }): ReactElement => {
    const used = have.has(k.toLowerCase())
    return (
      <span className={`kw-idea${used ? ' used' : ''}`}>
        <span>{k}</span>
        {used ? (
          <span className="muted small" aria-label="Already in your keywords">
            ✓
          </span>
        ) : (
          <>
            <button
              className="x"
              title="Add as a secondary keyword"
              aria-label={`Add ${k} as a secondary keyword`}
              onClick={() => add(k)}
            >
              ＋
            </button>
            <button
              className="x"
              title="Make this the main keyword"
              aria-label={`Make ${k} the main keyword`}
              onClick={() => {
                onSetMain(k)
                setJustAdded((s) => new Set(s).add(k))
              }}
            >
              ★
            </button>
          </>
        )}
      </span>
    )
  }

  const r = job.result
  return (
    <Modal
      title="Keyword research"
      onClose={onClose}
      wide
      footer={<button onClick={onClose}>Close</button>}
    >
      <p className="muted">
        Ask the AI for keyword ideas around a topic. These are{' '}
        <strong>ideas, not search data</strong>: there are no search volumes or difficulty scores,
        so check promising ones in a keyword tool before you build on them.
      </p>
      <div className="form two">
        <label>
          Seed keyword
          <input
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') run()
            }}
            placeholder="herbal tea"
            autoFocus
          />
        </label>
        <label>
          Audience <small>(optional)</small>
          <input
            value={audience}
            onChange={(e) => setAudience(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>
      </div>
      <div className="row">
        {job.running ? (
          <button onClick={job.cancel}>Cancel</button>
        ) : (
          <button className="primary" onClick={run} disabled={!seed.trim() || !status?.ready}>
            Research
          </button>
        )}
        <span className="muted small">about {formatUsd(estimate.expected)}</span>
      </div>
      {!status?.ready && (
        <div className="ai-error">
          <span>Add an API key for your chosen AI model first.</span>
          <button onClick={onSettings}>Open AI settings</button>
        </div>
      )}
      <AiErrorNote error={job.error} onSettings={onSettings} />
      {job.running && <p className="muted">Asking the AI…</p>}

      {r && (
        <div className="research">
          {r.groups.map((g) => (
            <section key={g.topic} className="research-group">
              <h4>
                {g.topic} <span className={`tag intent-${g.intent}`}>{g.intent}</span>
                <span className="muted small"> · {INTENT_TEXT[g.intent]}</span>
              </h4>
              <div className="chips">
                {g.keywords.map((k) => (
                  <Chip key={k} k={k} />
                ))}
              </div>
            </section>
          ))}
          {r.questions.length > 0 && (
            <section className="research-group">
              <h4>Questions people ask</h4>
              <div className="chips">
                {r.questions.map((k) => (
                  <Chip key={k} k={k} />
                ))}
              </div>
            </section>
          )}
          {r.related.length > 0 && (
            <section className="research-group">
              <h4>Related terms</h4>
              <div className="chips">
                {r.related.map((k) => (
                  <Chip key={k} k={k} />
                ))}
              </div>
            </section>
          )}
          <CostLine usd={r.costUsd} />
        </div>
      )}
    </Modal>
  )
}
