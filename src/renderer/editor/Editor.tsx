import { useEffect, useRef, type ReactElement } from 'react'
import { createSpinEditor, type EditorCallbacks, type EditorController } from './spinEditor'

interface Props {
  callbacks: EditorCallbacks
  onReady(c: EditorController): void
}

/** Mounts the CodeMirror editor once. Callbacks are read through a ref so they can change freely. */
export function Editor({ callbacks, onReady }: Props): ReactElement {
  const host = useRef<HTMLDivElement>(null)
  const cb = useRef(callbacks)
  cb.current = callbacks
  const ready = useRef(onReady)
  ready.current = onReady

  useEffect(() => {
    if (!host.current) return
    const c = createSpinEditor(host.current, () => cb.current)
    ready.current(c)
    return () => c.destroy()
  }, [])

  return <div className="editor-host" ref={host} />
}
