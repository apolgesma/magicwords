import { useState, type ReactElement } from 'react'
import { combineArticles, splitParagraphs } from '../../core/spintax'
import { Modal } from '../components/Modal'

interface Props {
  baseText: string
  onCombined(text: string): void
  onClose(): void
}

interface Added {
  name: string
  text: string
}

export function CombineDialog({ baseText, onCombined, onClose }: Props): ReactElement {
  const [added, setAdded] = useState<Added[]>([])
  const [error, setError] = useState('')

  const add = async (): Promise<void> => {
    setError('')
    try {
      const f = await window.mw.openArticleDialog()
      if (f) setAdded((a) => [...a, { name: f.name, text: f.text }])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const combined = added.reduce((acc, a) => combineArticles(acc, a.text), baseText)
  const baseParas = splitParagraphs(baseText).length

  return (
    <Modal
      title="Combine articles"
      onClose={onClose}
      footer={
        <>
          <button
            className="primary"
            disabled={added.length === 0}
            onClick={() => onCombined(combined)}
          >
            Combine
          </button>
          <button onClick={onClose}>Cancel</button>
        </>
      }
    >
      <p className="muted">
        Merges several articles on the same topic into one spun article. Paragraph 1 of every
        article becomes a spin of paragraph 1, and so on. Works best when the articles have the same
        number of paragraphs.
      </p>
      <ol className="combine-list">
        <li>
          <strong>Current article</strong> <span className="muted">· {baseParas} paragraphs</span>
        </li>
        {added.map((a, i) => {
          const n = splitParagraphs(a.text).length
          return (
            <li key={i}>
              <strong>{a.name}</strong>{' '}
              <span className={n === baseParas ? 'muted' : 'warn-text'}>
                · {n} paragraphs{n !== baseParas && ' (different from the first)'}
              </span>
              <button className="link" onClick={() => setAdded((x) => x.filter((_, j) => j !== i))}>
                remove
              </button>
            </li>
          )
        })}
      </ol>
      <div className="row">
        <button onClick={() => void add()}>Add article…</button>
      </div>
      {error && <p className="error">{error}</p>}
    </Modal>
  )
}
