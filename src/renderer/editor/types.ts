import type { Editor } from '@tiptap/core'

/** A range of the article's Markdown, as the checks and the AI work with it. */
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

/**
 * The editor as the rest of the app sees it. It shows the article formatted, but every text and
 * position here is the article's Markdown, so the checks, the AI and export need not know.
 */
export interface EditorController {
  /** the TipTap editor, for the formatting bar */
  readonly editor: Editor
  /** the article as Markdown */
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
  /** where a Markdown position is on screen */
  coordsAt(pos: number): { left: number; right: number; top: number; bottom: number } | null
  undo(): boolean
  redo(): boolean
  focus(): void
  destroy(): void
}
