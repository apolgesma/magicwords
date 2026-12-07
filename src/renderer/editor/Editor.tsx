import { useEffect, useRef, useState, type ReactElement } from 'react'
import { FormatBar } from './FormatBar'
import { SourceView } from './SourceView'
import type { EditorCallbacks, EditorController } from './types'
import { createEditor } from './wysiwyg'

interface Props {
  callbacks: EditorCallbacks
  onReady(c: EditorController): void
}

type View = 'formatted' | 'markdown' | 'html'
const VIEWS: Array<[View, string, string]> = [
  ['formatted', 'Formatted', 'The article as it will look'],
  ['markdown', 'Markdown', 'The article as Markdown'],
  ['html', 'HTML', 'The article as HTML']
]

/**
 * Mounts the article editor and its formatting bar once, with the Markdown and HTML views
 * beside it. Callbacks are read through a ref so they can change freely.
 */
export function Editor({ callbacks, onReady }: Props): ReactElement {
  const host = useRef<HTMLDivElement>(null)
  const cb = useRef(callbacks)
  cb.current = callbacks
  const ready = useRef(onReady)
  ready.current = onReady
  const [ctrl, setCtrl] = useState<EditorController | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [view, setView] = useState<View>('formatted')

  useEffect(() => {
    if (!host.current) return
    const c = createEditor(host.current, () => cb.current, {
      onLinkShortcut: () => setLinkOpen(true)
    })
    setCtrl(c)
    ready.current(c)
    return () => c.destroy()
  }, [])

  const pick = (v: View): void => {
    setView(v)
    setLinkOpen(false)
    // back in the formatted article, the cursor is where it was
    if (v === 'formatted') setTimeout(() => ctrl?.focus(), 0)
  }

  return (
    <div className="editor-wrap">
      <div className="editor-top">
        {ctrl && view === 'formatted' && (
          <FormatBar editor={ctrl.editor} linkOpen={linkOpen} setLinkOpen={setLinkOpen} />
        )}
        <div className="seg view-switch" role="radiogroup" aria-label="View">
          {VIEWS.map(([id, label, title]) => (
            <button
              key={id}
              role="radio"
              aria-checked={view === id}
              className={view === id ? 'on' : ''}
              title={title}
              onClick={() => pick(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div
        className="editor-host"
        ref={host}
        style={view === 'formatted' ? undefined : { display: 'none' }}
      />
      {ctrl && view !== 'formatted' && <SourceView key={view} ctrl={ctrl} kind={view} />}
    </div>
  )
}
