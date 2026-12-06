import { useMemo, useState, type ReactElement } from 'react'
import { ARTICLE_FORMATS, FORMATS, fillFormat, type ArticleFormat } from '../../core/formats'
import { stripSpins } from '../../core/spintax/convert'
import { Modal } from '../components/Modal'

export interface FormatResult {
  format: ArticleFormat
  text: string
  /** a file name from the filled-in fields */
  name: string
}

interface Props {
  onOpen(r: FormatResult): void
  /** write the article with Claude in this format instead */
  onWithClaude(format: ArticleFormat): void
  onClose(): void
}

/** Pick one of the five formats and open its starter article in the editor. */
export function FormatDialog({ onOpen, onWithClaude, onClose }: Props): ReactElement {
  const [format, setFormat] = useState<ArticleFormat>('howto')
  const [values, setValues] = useState<Record<string, string>>({})
  const info = FORMATS[format]
  const text = useMemo(() => fillFormat(format, values), [format, values])
  const title = /^#\s+(.+)$/m.exec(text)?.[1] ?? info.name

  const open = (): void =>
    onOpen({
      format,
      text,
      name: `${
        stripSpins(title, 'first')
          .replace(/[[\]|\\/:*?"<>]/g, '')
          .replace(/\s+/g, ' ')
          .trim() || info.name
      }.txt`
    })

  return (
    <Modal
      title="New article from a format"
      onClose={onClose}
      wide
      footer={
        <>
          <button
            onClick={() => onWithClaude(format)}
            title="The AI writes the article in this format"
          >
            Write it with AI…
          </button>
          <span className="grow" />
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={open}>
            Open in the editor
          </button>
        </>
      }
    >
      <div className="format-picker">
        <div className="list" role="listbox" aria-label="Formats">
          {ARTICLE_FORMATS.map((f) => (
            <button
              key={f}
              role="option"
              aria-selected={f === format}
              className={`list-row format-row${f === format ? ' current' : ''}`}
              onClick={() => setFormat(f)}
            >
              <strong>{FORMATS[f].name}</strong>
              <span className="muted small">{FORMATS[f].description}</span>
            </button>
          ))}
        </div>
        <div className="format-detail">
          <div className="form two">
            {info.fields.map((f) => (
              <label key={`${format}-${f.name}`}>
                {f.label}
                <input
                  value={values[f.name] ?? ''}
                  placeholder={`e.g. ${f.example}`}
                  onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
                  onKeyDown={(e) => e.stopPropagation()}
                />
              </label>
            ))}
          </div>
          <p className="muted small">
            Empty fields stay as [placeholders]: type over them, or fill them from a spreadsheet
            with Create from template (one article per row).
          </p>
          <p className="small format-tip">
            <strong>Spinning tip:</strong> {info.spinTip}
          </p>
          <textarea
            className="format-preview"
            readOnly
            value={text}
            aria-label="Preview"
            onKeyDown={(e) => e.stopPropagation()}
          />
        </div>
      </div>
    </Modal>
  )
}
