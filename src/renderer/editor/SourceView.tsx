import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import type { Transaction } from '@tiptap/pm/state'
import { htmlToMarkdown, markdownToHtml } from '../../core/doc/html'
import type { EditorController } from './types'

export type SourceKind = 'markdown' | 'html'

const toSource = (markdown: string, kind: SourceKind): string =>
  kind === 'html' ? markdownToHtml(markdown) : markdown
const fromSource = (source: string, kind: SourceKind): string =>
  kind === 'html' ? htmlToMarkdown(source) : source

/** how long typing pauses before the article takes it in */
const APPLY_MS = 400

/**
 * The article as Markdown or HTML, to read, copy or edit. What is typed here reaches the article
 * (and its checks) after a short pause, one undo step each time; changes made elsewhere, such as
 * an AI edit or a synonym, show here at once.
 */
export function SourceView({
  ctrl,
  kind
}: {
  ctrl: EditorController
  kind: SourceKind
}): ReactElement {
  const [value, setValue] = useState(() => toSource(ctrl.getText(), kind))
  const [copied, setCopied] = useState(false)
  /** typed text not yet in the article */
  const pending = useRef<string | null>(null)
  const applying = useRef(false)

  const apply = useCallback(() => {
    const source = pending.current
    if (source === null) return
    pending.current = null
    const markdown = fromSource(source, kind)
    if (markdown === ctrl.getText()) return
    applying.current = true
    try {
      ctrl.applyText(markdown)
    } finally {
      applying.current = false
    }
  }, [ctrl, kind])

  useEffect(() => {
    if (pending.current === null) return
    const t = setTimeout(apply, APPLY_MS)
    return () => clearTimeout(t)
  }, [value, apply])
  // leaving the view keeps what was typed
  useEffect(() => () => apply(), [apply])

  useEffect(() => {
    const onChange = ({ transaction }: { transaction: Transaction }): void => {
      if (!transaction.docChanged || applying.current) return
      pending.current = null
      setValue(toSource(ctrl.getText(), kind))
    }
    ctrl.editor.on('transaction', onChange)
    return () => {
      ctrl.editor.off('transaction', onChange)
    }
  }, [ctrl, kind])

  const name = kind === 'html' ? 'HTML' : 'Markdown'
  return (
    <div className="source-view">
      <div className="source-bar">
        <span className="muted small">
          {kind === 'html'
            ? 'The article as HTML, for a website. Changes you make here show in Formatted.'
            : 'The article as Markdown. Changes you make here show in Formatted.'}
        </span>
        <button
          className="fmt wide"
          title={`Copy the ${name}`}
          onClick={() =>
            void window.mw.writeClipboard({ text: value }).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            })
          }
        >
          {copied ? 'Copied' : `Copy ${name}`}
        </button>
      </div>
      <textarea
        className="source"
        aria-label={`Article ${name}`}
        spellCheck={false}
        value={value}
        onChange={(e) => {
          pending.current = e.target.value
          setValue(e.target.value)
        }}
        onBlur={apply}
      />
    </div>
  )
}
