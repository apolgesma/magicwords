import { defaultKeymap, history, historyKeymap, redo, undo } from '@codemirror/commands'
import {
  EditorState,
  StateEffect,
  StateField,
  type ChangeSpec,
  type Extension
} from '@codemirror/state'
import { Decoration, EditorView, drawSelection, keymap, type DecorationSet } from '@codemirror/view'

export interface Range {
  from: number
  to: number
}

export interface KeywordMark extends Range {
  main: boolean
}

export interface EditorCallbacks {
  onDocChange(text: string): void
  onSelectionChange(sel: Range & { text: string }): void
  /** spell-check results are out of date: ask for a rescan */
  onNeedScan(): void
  onContextMenu(pos: number, x: number, y: number): void
}

export interface EditorController {
  readonly view: EditorView
  getText(): string
  /** replace the whole document and clear undo history (opening a file) */
  setText(text: string): void
  /** replace the document as ONE undoable edit, changing only what differs */
  applyText(text: string, sel?: Range): void
  getSelection(): Range
  setSelection(from: number, to: number): void
  setMisspelled(ranges: Range[], forText: string): boolean
  /** highlight keyword occurrences (main keyword stronger than secondary ones) */
  setKeywordMarks(marks: KeywordMark[]): void
  undo(): boolean
  redo(): boolean
  focus(): void
  destroy(): void
}

// ---------------------------------------------------- results of background scans

const setMisspelledEffect = StateEffect.define<Range[]>()

function rangeField(
  effect: typeof setMisspelledEffect,
  className: string
): StateField<DecorationSet> {
  const mark = Decoration.mark({ class: className })
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
      deco = deco.map(tr.changes) // highlights follow the text while typing
      for (const e of tr.effects) {
        if (e.is(effect)) {
          deco = Decoration.set(
            e.value.filter((r) => r.to > r.from).map((r) => mark.range(r.from, r.to)),
            true
          )
        }
      }
      return deco
    },
    provide: (f) => EditorView.decorations.from(f)
  })
}

const setKeywordEffect = StateEffect.define<KeywordMark[]>()
const mainMark = Decoration.mark({ class: 'cm-keyword cm-keyword-main' })
const secondaryMark = Decoration.mark({ class: 'cm-keyword' })
const keywordField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes)
    for (const e of tr.effects) {
      if (e.is(setKeywordEffect)) {
        deco = Decoration.set(
          e.value
            .filter((r) => r.to > r.from)
            .map((r) => (r.main ? mainMark : secondaryMark).range(r.from, r.to)),
          true
        )
      }
    }
    return deco
  },
  provide: (f) => EditorView.decorations.from(f)
})

const misspelledField = rangeField(setMisspelledEffect, 'cm-misspelled')

// ------------------------------------------------------------------------- editor

const theme = EditorView.theme({
  '&': { height: '100%' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-editor)', lineHeight: '1.65' },
  '.cm-content': { padding: '14px 18px', caretColor: 'var(--text)' }
})

/** Smallest single change that turns `a` into `b`. */
export function diffChange(
  a: string,
  b: string
): ChangeSpec & { from: number; to: number; insert: string } {
  let start = 0
  const max = Math.min(a.length, b.length)
  while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) {
    endA--
    endB--
  }
  return { from: start, to: endA, insert: b.slice(start, endB) }
}

export function createEditor(
  parent: HTMLElement,
  cb: () => EditorCallbacks,
  initialText = ''
): EditorController {
  const extensions: Extension[] = [
    history(),
    drawSelection(),
    EditorView.lineWrapping,
    keymap.of([...defaultKeymap, ...historyKeymap]),
    misspelledField,
    keywordField,
    theme,
    EditorView.updateListener.of((u) => {
      if (u.docChanged) {
        cb().onDocChange(u.state.doc.toString())
        cb().onNeedScan()
      }
      if (u.docChanged || u.selectionSet) {
        const s = u.state.selection.main
        cb().onSelectionChange({ from: s.from, to: s.to, text: u.state.sliceDoc(s.from, s.to) })
      }
    }),
    EditorView.domEventHandlers({
      contextmenu: (e, v) => {
        const pos = v.posAtCoords({ x: e.clientX, y: e.clientY })
        if (pos === null) return false
        cb().onContextMenu(pos, e.clientX, e.clientY)
        return false
      }
    })
  ]

  const view = new EditorView({
    parent,
    state: EditorState.create({ doc: initialText, extensions })
  })

  const ctrl: EditorController = {
    view,
    getText: () => view.state.doc.toString(),
    setText(text) {
      view.setState(EditorState.create({ doc: text, extensions }))
      cb().onDocChange(text)
      cb().onNeedScan()
    },
    applyText(text, sel) {
      const change = diffChange(view.state.doc.toString(), text)
      const length = text.length
      view.dispatch({
        changes: change,
        selection: sel
          ? { anchor: Math.min(sel.from, length), head: Math.min(sel.to, length) }
          : undefined,
        scrollIntoView: true,
        userEvent: 'input'
      })
    },
    getSelection() {
      const s = view.state.selection.main
      return { from: s.from, to: s.to }
    },
    setSelection(from, to) {
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true })
    },
    setMisspelled(ranges, forText) {
      if (view.state.doc.toString() !== forText) return false // the text moved on: result is stale
      view.dispatch({ effects: setMisspelledEffect.of(ranges) })
      return true
    },
    setKeywordMarks(marks) {
      view.dispatch({ effects: setKeywordEffect.of(marks) })
    },
    undo: () => undo(view),
    redo: () => redo(view),
    focus: () => view.focus(),
    destroy: () => view.destroy()
  }
  return ctrl
}
