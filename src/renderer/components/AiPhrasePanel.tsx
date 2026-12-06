import { useState, type ReactElement } from 'react'
import { estimateCost } from '../../core/ai/estimate'
import { formatUsd } from '../../core/ai/models'
import { PHRASE_COUNTS } from '../../core/ai/prompts'
import type { AiStatus, PhraseIdea } from '../../shared/api'
import { useJob } from '../lib/useJob'
import { AiErrorNote, CostLine } from './AiBits'

interface Props {
  projectId: number
  status: AiStatus | null
  /** phrases already in My synonyms, so the AI does not suggest them again */
  existing(): Promise<string[]>
  onSettings(): void
  onSpent(): void
  /** entries were saved: reload the list */
  onAdded(message: string): void
  onClose(): void
}

type Count = (typeof PHRASE_COUNTS)[number]

/** Ask the AI for phrases with alternatives, review them, and add the ones you keep. */
export function AiPhrasePanel({
  projectId,
  status,
  existing,
  onSettings,
  onSpent,
  onAdded,
  onClose
}: Props): ReactElement {
  const [topic, setTopic] = useState('')
  const [count, setCount] = useState<Count>(50)
  const [off, setOff] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const job = useJob<{ phrases: PhraseIdea[]; costUsd: number }>(onSpent)

  const model = status?.settings.qualityModel ?? 'claude-sonnet-5-5'
  const estimate = estimateCost([{ model, inputTokens: 900, outputTokens: count * 35 }])
  const phrases = job.result?.phrases ?? []
  const chosen = phrases.filter((p) => !off.has(p.phrase))

  const run = (): void => {
    setOff(new Set())
    setSaveError('')
    void job.run(async (requestId) =>
      window.mw.aiPhrases({
        requestId,
        projectId,
        topic: topic.trim() || undefined,
        count,
        existing: await existing()
      })
    )
  }

  const toggle = (phrase: string): void =>
    setOff((s) => {
      const next = new Set(s)
      if (next.has(phrase)) next.delete(phrase)
      else next.add(phrase)
      return next
    })

  const add = async (): Promise<void> => {
    setSaving(true)
    setSaveError('')
    try {
      const r = await window.mw.addCustomSynonymsMany(chosen)
      onAdded(
        `Added ${r.added} new${r.updated ? `, ${r.updated} updated` : ''}${r.skipped ? `, ${r.skipped} already there` : ''}`
      )
      onClose()
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="ai-phrases" aria-label="Generate phrases with AI">
      <div className="ai-phrases-head">
        <h4>Generate phrases with AI</h4>
        <button className="link" onClick={onClose}>
          close
        </button>
      </div>
      <p className="muted small">
        The AI suggests common phrases with alternatives that should fit in any sentence. Untick the
        ones you do not want, then add the rest to My synonyms.
      </p>
      <div className="row">
        <input
          className="grow"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter' && !job.running && status?.ready) run()
          }}
          placeholder="Topic, for example home improvement (leave empty for everyday writing)"
          aria-label="Topic"
          autoFocus
        />
        <select
          value={count}
          onChange={(e) => setCount(Number(e.target.value) as Count)}
          aria-label="How many phrases"
        >
          {PHRASE_COUNTS.map((n) => (
            <option key={n} value={n}>
              {n} phrases
            </option>
          ))}
        </select>
        {job.running ? (
          <button onClick={job.cancel}>Cancel</button>
        ) : (
          <button className="primary" onClick={run} disabled={!status?.ready}>
            Generate
          </button>
        )}
      </div>
      <p className="muted small">
        About {formatUsd(estimate.expected)} with{' '}
        {status?.models.find((m) => m.id === model)?.label ?? model} (your writing model).
      </p>
      {!status?.ready && (
        <div className="ai-error">
          <span>Add an API key for your chosen AI model first.</span>
          <button onClick={onSettings}>Open AI settings</button>
        </div>
      )}
      <AiErrorNote error={job.error} onSettings={onSettings} />
      {job.running && <p className="muted">Asking the AI…</p>}

      {phrases.length > 0 && (
        <>
          <div className="row">
            <strong>
              {chosen.length} of {phrases.length} selected
            </strong>
            <button className="link" onClick={() => setOff(new Set())}>
              all
            </button>
            <button className="link" onClick={() => setOff(new Set(phrases.map((p) => p.phrase)))}>
              none
            </button>
          </div>
          <div className="list ai-phrase-list" role="list">
            {phrases.map((p) => (
              <label key={p.phrase} className="list-row ai-phrase-row" role="listitem">
                <input
                  type="checkbox"
                  checked={!off.has(p.phrase)}
                  onChange={() => toggle(p.phrase)}
                />
                <strong>{p.phrase}</strong>
                <span className="muted">{p.alternatives.join(' | ')}</span>
              </label>
            ))}
          </div>
          <div className="row">
            <button
              className="primary"
              disabled={chosen.length === 0 || saving}
              onClick={() => void add()}
            >
              Add {chosen.length} to My synonyms
            </button>
            <CostLine usd={job.result?.costUsd} />
          </div>
          {saveError && <p className="error">{saveError}</p>}
        </>
      )}
    </section>
  )
}
