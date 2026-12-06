import { useState, type ReactElement } from 'react'
import { Modal } from '../components/Modal'

interface Props {
  title: string
  /** the ready-to-paste <script type="application/ld+json"> block */
  script: string
  fileName: string
  note?: string
  onClose(): void
}

export function SchemaDialog({ title, script, fileName, note, onClose }: Props): ReactElement {
  const [msg, setMsg] = useState('')
  const flash = (m: string): void => {
    setMsg(m)
    setTimeout(() => setMsg(''), 2500)
  }
  return (
    <Modal
      title={title}
      onClose={onClose}
      wide
      footer={
        <>
          <button
            className="primary"
            onClick={() => void navigator.clipboard.writeText(script).then(() => flash('Copied'))}
          >
            Copy
          </button>
          <button
            onClick={() =>
              void window.mw.saveTextDialog(fileName, script).then((p) => p && flash('Saved'))
            }
          >
            Save…
          </button>
          <span className="flash">{msg}</span>
          <button onClick={onClose}>Close</button>
        </>
      }
    >
      <p className="muted">
        Paste this into the <code>&lt;head&gt;</code> of your page (or your CMS's custom-code box).
      </p>
      {note && <p className="warn">{note}</p>}
      <textarea className="export-text" readOnly value={script} aria-label="Schema markup" />
    </Modal>
  )
}
