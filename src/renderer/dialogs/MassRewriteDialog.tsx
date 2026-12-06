import { useMemo, useState, type ReactElement } from 'react'
import { countVariants, parse } from '../../core/spintax'
import { MassRunPanel } from '../components/MassRunPanel'
import { Modal } from '../components/Modal'
import { formatCount } from '../lib/text'
import { useMassRun } from '../lib/useMassRun'

interface Props {
  text: string
  title: string
  projectId: number
  onClose(): void
}

export function MassRewriteDialog({ text, title, projectId, onClose }: Props): ReactElement {
  const run = useMassRun()
  const [count, setCount] = useState(10)
  const [pattern, setPattern] = useState('{title}-{n}.txt')
  const [name, setName] = useState(title)
  const [minUniq, setMinUniq] = useState(0)
  const [compareLibrary, setCompareLibrary] = useState(false)
  const variants = useMemo(() => countVariants(parse(text).nodes), [text])

  const valid = Number.isInteger(count) && count >= 1 && count <= 10000
  const canStart = valid && !!run.folder && !run.running && text.trim().length > 0

  return (
    <Modal
      title="Mass rewrite"
      onClose={onClose}
      footer={
        <>
          {run.running ? (
            <button onClick={run.cancel}>Cancel</button>
          ) : (
            <button
              className="primary"
              disabled={!canStart}
              onClick={() =>
                void run.start({
                  text,
                  count,
                  pattern,
                  title: name,
                  projectId,
                  minUniqueness: minUniq,
                  compareLibrary
                })
              }
            >
              Rewrite
            </button>
          )}
          <button onClick={onClose}>Close</button>
        </>
      }
    >
      <p className="muted">
        Creates many different articles from this spun text and saves each one as a file. This
        article can produce {formatCount(variants)} different versions.
      </p>
      <div className="form">
        <label>
          How many articles
          <input
            type="number"
            min={1}
            max={10000}
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
            disabled={run.running}
          />
        </label>
        <label>
          File name
          <input
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            disabled={run.running}
          />
          <small>
            {'{title}'} article title · {'{n}'} number · {'{date}'} today
          </small>
        </label>
        <label>
          Title
          <input value={name} onChange={(e) => setName(e.target.value)} disabled={run.running} />
        </label>
      </div>
      <div className="form two">
        <label>
          Minimum difference from the original (%)
          <input
            type="number"
            min={0}
            max={100}
            value={minUniq}
            onChange={(e) => setMinUniq(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
            disabled={run.running}
          />
          <small>0 = no limit. Articles that copy too much of the original are skipped.</small>
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            checked={compareLibrary}
            onChange={(e) => setCompareLibrary(e.target.checked)}
            disabled={run.running}
          />
          Also compare with the saved articles in this project
        </label>
      </div>
      <p className="muted small">Protected words and your keywords are kept in every article.</p>
      {!valid && <p className="error">Choose a number between 1 and 10,000.</p>}
      {valid && variants < BigInt(count) && (
        <p className="warn">
          Only {formatCount(variants)} different version{variants === 1n ? '' : 's'} exist, so you
          will get fewer than {count} articles.
        </p>
      )}
      <MassRunPanel run={run} minUniqueness={minUniq} />
    </Modal>
  )
}
