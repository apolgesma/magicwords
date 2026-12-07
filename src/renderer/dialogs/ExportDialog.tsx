import { useMemo, useState, type ReactElement } from 'react'
import { parseDocument } from '../../core/export/document'
import { renderBodyHtml, renderHtmlDocument, renderPlainText } from '../../core/export/render'
import type { PageMeta } from '../../core/seo/types'
import type { ExportFormat } from '../../shared/api'
import { Modal } from '../components/Modal'

interface Props {
  text: string
  title: string
  meta: PageMeta
  /** the format used last */
  initialFormat: ExportFormat
  /** remember the chosen format for next time */
  onFormat(format: ExportFormat): void
  onClose(): void
}

const FORMATS: Array<{ id: ExportFormat; label: string; hint: string }> = [
  {
    id: 'docx',
    label: 'Word',
    hint: '.docx with real headings, lists, links, tables and pictures'
  },
  {
    id: 'html',
    label: 'Web page',
    hint: '.html with the title tag and description from the SEO tab'
  },
  { id: 'md', label: 'Markdown', hint: '.md, the text as you see it in the editor' },
  { id: 'txt', label: 'Plain text', hint: '.txt without Markdown marks (#, **, [link](url))' }
]

/** Save the article as Word, a web page, Markdown or plain text. */
export function ExportDialog({
  text,
  title,
  meta,
  initialFormat,
  onFormat,
  onClose
}: Props): ReactElement {
  // kept in the app settings, not localStorage: Electron's first localStorage read can block
  // the page for seconds
  const [format, setFormat] = useState<ExportFormat>(
    FORMATS.some((f) => f.id === initialFormat) ? initialFormat : 'docx'
  )
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  const blocks = useMemo(() => parseDocument(text), [text])
  const preview = useMemo((): { html?: string; text?: string } => {
    if (format === 'docx' || format === 'html') return { html: renderBodyHtml(blocks) }
    if (format === 'txt') return { text: renderPlainText(blocks) }
    return { text }
  }, [text, blocks, format])

  const flash = (text: string, bad = false): void => {
    setNote({ text, bad })
    if (!bad) setTimeout(() => setNote(null), 2500)
  }
  const pick = (f: ExportFormat): void => {
    setFormat(f)
    onFormat(f)
  }

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const path = await window.mw.exportArticle({
        format,
        name: title || 'article',
        title: title || 'Article',
        text,
        meta
      })
      if (path) flash(`Saved ${path.replace(/^.*[\\/]/, '')}`)
    } catch (e) {
      flash(
        e instanceof Error
          ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
          : String(e),
        true
      )
    } finally {
      setBusy(false)
    }
  }

  const copyText = (): string =>
    format === 'html'
      ? renderHtmlDocument(blocks, { fallbackTitle: title, meta })
      : (preview.text ?? '')

  const fmt = FORMATS.find((f) => f.id === format) as (typeof FORMATS)[number]

  return (
    <Modal
      title="Export"
      onClose={onClose}
      wide
      footer={
        <>
          {note && <span className={note.bad ? 'flash error' : 'flash'}>{note.text}</span>}
          {(format === 'docx' || format === 'html') && (
            <button
              onClick={() =>
                void window.mw
                  .writeClipboard({ html: renderBodyHtml(blocks), text: renderPlainText(blocks) })
                  .then(() => flash('Copied with its formatting'))
              }
              title="Copy the article with its headings, bold, links and tables, to paste into WordPress, Google Docs, Word or an email"
            >
              Copy formatted
            </button>
          )}
          {format !== 'docx' && (
            <button
              onClick={() =>
                void navigator.clipboard.writeText(copyText()).then(() => flash('Copied'))
              }
              title={format === 'html' ? 'Copy the web page source' : 'Copy the text'}
            >
              Copy
            </button>
          )}
          <button className="primary" disabled={busy} onClick={() => void save()}>
            Save…
          </button>
          <button onClick={onClose}>Close</button>
        </>
      }
    >
      <div className="seg" role="radiogroup" aria-label="Format">
        {FORMATS.map((f) => (
          <button
            key={f.id}
            role="radio"
            aria-checked={format === f.id}
            className={format === f.id ? 'on' : ''}
            onClick={() => pick(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <p className="muted small">{fmt.hint}</p>

      {preview.html !== undefined ? (
        <div
          className="doc-preview"
          aria-label="Preview"
          // made by renderBodyHtml, which escapes all article text and keeps only http(s) links
          dangerouslySetInnerHTML={{ __html: preview.html }}
          onClick={(e) => e.preventDefault()}
        />
      ) : (
        <textarea className="export-text" readOnly value={preview.text} aria-label="Preview" />
      )}
    </Modal>
  )
}
