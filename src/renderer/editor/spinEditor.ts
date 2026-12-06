import { defaultKeymap, history, historyKeymap, redo, undo } from '@codemirror/commands'
import {
  EditorState,
  StateEffect,
  StateField,
  type ChangeSpec,
  type Extension
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  drawSelection,
  keymap,
  type DecorationSet,
  type ViewUpdate
} from '@codemirror/view'
import { removeOptionAt, unspinAt } from '../../core/spintax/edit'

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
  onF1(): void
  /** fast-spin or spell-check results are out of date: ask for a rescan */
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
  setSpinnable(ranges: Range[], forText: string): boolean
  setMisspelled(ranges: Range[], forText: string): boolean
  /** highlight keyword occurrences (main keyword stronger than secondary ones) */
  setKeywordMarks(marks: KeywordMark[]): void
  setFastSpin(on: boolean): void
  setRemoveMode(on: boolean): void
  /** move to the next / previous highlighted word. Returns false if there is none. */
  stepSpinnable(direction: 1 | -1): boolean
  /** click-to-remove logic, also used by tests. Returns true if the text changed. */
  removeAt(pos: number, onlyOption: boolean): boolean
  coordsAtSelection(): { left: number; bottom: number } | null
  undo(): boolean
  redo(): boolean
  focus(): void
  destroy(): void
}

// ------------------------------------------------------------------- spin colouring

const OPEN = Decoration.mark({ class: 'cm-brace' })
const SEP = Decoration.mark({ class: 'cm-sep' })
const BAD = Decoration.mark({ class: 'cm-bad' })
const groupMarks = Array.from({ length: 6 }, (_, d) =>
  Decoration.mark({ class: `cm-spin cm-d${d}` })
)

/** Colour every {group} by nesting depth; mark stray or unclosed braces as errors. */
export function spinDecorations(text: string): DecorationSet {
  const out: Array<ReturnType<typeof OPEN.range>> = []
  const stack: number[] = []
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 92 /* \ */) {
      i++
    } else if (c === 123 /* { */) {
      stack.push(i)
    } else if (c === 125 /* } */) {
      const open = stack.pop()
      if (open === undefined) {
        out.push(BAD.range(i, i + 1))
      } else {
        out.push((groupMarks[stack.length % 6] as typeof OPEN).range(open, i + 1))
        out.push(OPEN.range(open, open + 1), OPEN.range(i, i + 1))
      }
    } else if (c === 124 /* | */ && stack.length > 0) {
      out.push(SEP.range(i, i + 1))
    }
  }
  for (const open of stack) out.push(BAD.range(open, open + 1))
  return Decoration.set(out, true)
}

const spinColours = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = spinDecorations(view.state.doc.toString())
    }
    update(u: ViewUpdate): void {
      if (u.docChanged) this.decorations = spinDecorations(u.state.doc.toString())
    }
  },
  { decorations: (v) => v.decorations }
)

// ---------------------------------------------------- results of background scans

const setSpinnableEffect = StateEffect.define<Range[]>()
const setMisspelledEffect = StateEffect.define<Range[]>()

function rangeField(
  effect: typeof setSpinnableEffect,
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

const spinnableField = rangeField(setSpinnableEffect, 'cm-spinnable')
const misspelledField = rangeField(setMisspelledEffect, 'cm-misspelled')

function fieldRanges(state: EditorState, field: StateField<DecorationSet>): Range[] {
  const out: Range[] = []
  const iter = state.field(field).iter()
  while (iter.value) {
    out.push({ from: iter.from, to: iter.to })
    iter.next()
  }
  return out
}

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

export function createSpinEditor(
  parent: HTMLElement,
  cb: () => EditorCallbacks,
  initialText = ''
): EditorController {
  let fastSpin = false
  let removeMode = false

  const stepSpinnable = (direction: 1 | -1): boolean => {
    const ranges = fieldRanges(view.state, spinnableField)
    if (ranges.length === 0) return false
    const sel = view.state.selection.main
    let target: Range | undefined
    if (direction === 1)
      target = ranges.find((r) => r.from >= (sel.empty ? sel.head : sel.to)) ?? ranges[0]
    else {
      const before = ranges.filter((r) => r.to <= (sel.empty ? sel.head : sel.from))
      target = before[before.length - 1] ?? ranges[ranges.length - 1]
    }
    if (!target) return false
    view.dispatch({
      selection: { anchor: target.from, head: target.to },
      effects: EditorView.scrollIntoView(target.from, { y: 'center' })
    })
    return true
  }

  const removeAt = (pos: number, onlyOption: boolean): boolean => {
    const text = view.state.doc.toString()
    const r = onlyOption ? removeOptionAt(text, pos) : unspinAt(text, pos)
    if (!r) return false
    ctrl.applyText(r.text, { from: r.selStart, to: r.selEnd })
    return true
  }

  const extensions: Extension[] = [
    history(),
    drawSelection(),
    EditorView.lineWrapping,
    keymap.of([
      {
        key: 'Tab',
        run: () => fastSpin && stepSpinnable(1)
      },
      {
        key: 'Shift-Tab',
        run: () => fastSpin && stepSpinnable(-1)
      },
      {
        key: 'F1',
        run: () => {
          cb().onF1()
          return true
        }
      },
      ...defaultKeymap,
      ...historyKeymap
    ]),
    spinColours,
    spinnableField,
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
      mousedown: (e, v) => {
        if (!removeMode || e.button !== 0) return false
        const pos = v.posAtCoords({ x: e.clientX, y: e.clientY })
        if (pos === null) return false
        const changed = removeAt(pos, e.ctrlKey || e.metaKey)
        if (changed) e.preventDefault()
        return changed
      },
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
    setSpinnable(ranges, forText) {
      if (view.state.doc.toString() !== forText) return false // the text moved on: result is stale
      view.dispatch({ effects: setSpinnableEffect.of(ranges) })
      return true
    },
    setMisspelled(ranges, forText) {
      if (view.state.doc.toString() !== forText) return false
      view.dispatch({ effects: setMisspelledEffect.of(ranges) })
      return true
    },
    setKeywordMarks(marks) {
      view.dispatch({ effects: setKeywordEffect.of(marks) })
    },
    setFastSpin(on) {
      fastSpin = on
      if (!on) view.dispatch({ effects: setSpinnableEffect.of([]) })
    },
    setRemoveMode(on) {
      removeMode = on
      view.dom.classList.toggle('remove-mode', on)
    },
    stepSpinnable,
    removeAt,
    coordsAtSelection() {
      const c = view.coordsAtPos(view.state.selection.main.head)
      return c ? { left: c.left, bottom: c.bottom } : null
    },
    undo: () => undo(view),
    redo: () => redo(view),
    focus: () => view.focus(),
    destroy: () => view.destroy()
  }
  return ctrl
}
