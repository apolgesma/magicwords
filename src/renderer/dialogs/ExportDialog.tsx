import { useMemo, useState, type ReactElement } from 'react'
import {
  containsPhrase,
  fromSpinTags,
  generateMany,
  parse,
  stripSpins,
  toSpinTags,
  validate
} from '../../core/spintax'
import { parseDocument } from '../../core/export/document'
import { renderBodyHtml, renderHtmlDocument, renderPlainText } from '../../core/export/render'
import type { PageMeta } from '../../core/seo/types'
import type { ExportFormat } from '../../shared/api'
import { Modal } from '../components/Modal'

interface Props {
  text: string
  title: string
  meta: PageMeta
  protectedWords: string[]
  /** the format used last */
  initialFormat: ExportFormat
  /** remember the chosen format for next time */
  onFormat(format: ExportFormat): void
  onConvertFromTags(text: string): void
  onClose(): void
}

const FORMATS: Array<{ id: ExportFormat; label: string; hint: string }> = [
  { id: 'docx', label: 'Word', hint: '.docx with real headings, lists, links and tables' },
  {
    id: 'html',
    label: 'Web page',
    hint: '.html with the title tag and description from the SEO tab'
  },
  { id: 'md', label: 'Markdown', hint: '.md, the text as you see it in the editor' },
  { id: 'txt', label: 'Plain text', hint: '.txt without Markdown marks (#, **, [link](url))' },
  {
    id: 'spintags',
    label: '[spin] tags',
    hint: 'the spintax with {a|b} written as [spin]a|b[/spin]'
  }
]

type Content = 'original' | 'version' | 'spintax'

/** Save the article as Word, a web page, Markdown, plain text, or spintax with [spin] tags. */
export function ExportDialog({
  text,
  title,
  meta,
  protectedWords,
  initialFormat,
  onFormat,
  onConvertFromTags,
  onClose
}: Props): ReactElement {
  // kept in the app settings, not localStorage: Electron's first localStorage read can block
  // the page for seconds
  const [format, setFormat] = useState<ExportFormat>(initialFormat)
  const hasSpins = useMemo(() => parse(text).nodes.some((n) => n.type === 'spin'), [text])
  const [content, setContent] = useState<Content>(hasSpins ? 'version' : 'spintax')
  const [seed, setSeed] = useState(() => Math.random())
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const problems = useMemo(() => validate(text).filter((e) => e.severity === 'error'), [text])
  const hasTags = /\[spin\]/i.test(text)

  // protected words that occur in the article must survive the rewrite
  const required = useMemo(() => {
    const original = stripSpins(text, 'first')
    return protectedWords.filter((p) => containsPhrase(original, p))
  }, [text, protectedWords])

  const version = useMemo(() => {
    if (!hasSpins || content !== 'version') return null
    return (
      generateMany(parse(text).nodes, 1, { seed, unique: false, required, maxAttempts: 500 })
        .versions[0] ?? null
    )
  }, [text, seed, required, hasSpins, content])

  /** the text that goes into the file */
  const chosen =
    format === 'spintags' || !hasSpins || content === 'spintax'
      ? text
      : content === 'original'
        ? stripSpins(text, 'first')
        : version
  const blocks = useMemo(() => (chosen === null ? [] : parseDocument(chosen)), [chosen])
  const preview = useMemo((): { html?: string; text?: string } => {
    if (chosen === null) return { text: '' }
    if (format === 'docx' || format === 'html') return { html: renderBodyHtml(blocks) }
    if (format === 'txt') return { text: renderPlainText(blocks) }
    if (format === 'spintags') return { text: toSpinTags(chosen) }
    return { text: chosen }
  }, [chosen, blocks, format])

  const flash = (text: string, bad = false): void => {
    setNote({ text, bad })
    if (!bad) setTimeout(() => setNote(null), 2500)
  }
  const pick = (f: ExportFormat): void => {
    setFormat(f)
    onFormat(f)
  }

  const save = async (): Promise<void> => {
    if (chosen === null) return
    setBusy(true)
    try {
      const path = await window.mw.exportArticle({
        format,
        name: title || 'article',
        title: title || 'Article',
        text: chosen,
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
  const showsBraces = hasSpins && content === 'spintax' && format !== 'spintags' && format !== 'md'

  return (
    <Modal
      title="Export"
      onClose={onClose}
      wide
      footer={
        <>
          {note && <span className={note.bad ? 'flash error' : 'flash'}>{note.text}</span>}
          {format !== 'docx' && (
            <button
              disabled={chosen === null}
              onClick={() =>
                void navigator.clipboard.writeText(copyText()).then(() => flash('Copied'))
              }
              title={format === 'html' ? 'Copy the web page source' : 'Copy the text'}
            >
              Copy
            </button>
          )}
          <button
            className="primary"
            disabled={busy || chosen === null}
            onClick={() => void save()}
          >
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

      {hasSpins && format !== 'spintags' && (
        <div className="export-content" role="radiogroup" aria-label="What to export">
          <label className="check-row">
            <input
              type="radio"
              name="content"
              checked={content === 'version'}
              onChange={() => setContent('version')}
            />
            A rewritten version
            {content === 'version' && (
              <button className="link" onClick={() => setSeed(Math.random())}>
                another one
              </button>
            )}
          </label>
          <label className="check-row">
            <input
              type="radio"
              name="content"
              checked={content === 'original'}
              onChange={() => setContent('original')}
            />
            The original wording (first option of every spin)
          </label>
          <label className="check-row">
            <input
              type="radio"
              name="content"
              checked={content === 'spintax'}
              onChange={() => setContent('spintax')}
            />
            The spintax as written, with {'{a|b}'}
          </label>
        </div>
      )}

      {problems.length > 0 && (
        <p className="warn">
          The article has {problems.length} spin error{problems.length === 1 ? '' : 's'} (shown in
          red in the editor). Fix them first or the export may be wrong.
        </p>
      )}
      {showsBraces && (
        <p className="warn">The braces and | marks will appear in the file exactly as typed.</p>
      )}
      {chosen === null && (
        <p className="error">
          No version could be made that keeps your protected words. Check the spins around them.
        </p>
      )}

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

      {hasTags && (
        <div className="row">
          <button
            onClick={() => {
              onConvertFromTags(fromSpinTags(text))
              onClose()
            }}
          >
            The editor text already uses [spin] tags: convert it to {'{a|b}'}
          </button>
        </div>
      )}
    </Modal>
  )
}
