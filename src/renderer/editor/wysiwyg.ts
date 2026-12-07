/**
 * The article editor: TipTap (ProseMirror) showing the article formatted, with the article kept
 * as Markdown for everything else. Positions coming in and going out are Markdown offsets; the
 * PosMap from src/core/doc/convert.ts translates them.
 */
import { Editor, Extension } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import type { Node as PMNode, Slice } from '@tiptap/pm/model'
import { EditorState, Plugin, PluginKey, TextSelection, type Selection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { docToMarkdown, markdownToDoc, type NodeJSON } from '../../core/doc/convert'
import { documentExtensions } from '../../core/doc/extensions'
import { cleanHtmlString, isFormattedHtml, markdownSlice } from '../../core/doc/html'
import type { PosMap } from '../../core/doc/posMap'
import { docChange } from '../../core/doc/replace'
import type { EditorCallbacks, EditorController, KeywordMark, Range } from './types'

// ---------------------------------------------------------------- highlights

interface Marks {
  spell: DecorationSet
  keywords: DecorationSet
}
interface MarksMeta {
  spell?: Decoration[]
  keywords?: Decoration[]
}

const marksKey = new PluginKey<Marks>('mwMarks')

/** Spelling and keyword highlights. They follow the text while typing, like the old editor's. */
const highlights = new Plugin<Marks>({
  key: marksKey,
  state: {
    init: () => ({ spell: DecorationSet.empty, keywords: DecorationSet.empty }),
    apply(tr, value) {
      const meta = tr.getMeta(marksKey) as MarksMeta | undefined
      return {
        spell: meta?.spell
          ? DecorationSet.create(tr.doc, meta.spell)
          : value.spell.map(tr.mapping, tr.doc),
        keywords: meta?.keywords
          ? DecorationSet.create(tr.doc, meta.keywords)
          : value.keywords.map(tr.mapping, tr.doc)
      }
    }
  },
  props: {
    decorations(state) {
      const m = marksKey.getState(state)
      if (!m) return null
      return DecorationSet.create(state.doc, [...m.spell.find(), ...m.keywords.find()])
    }
  }
})

/**
 * A picture in the article. One that cannot be shown (a missing file, a path relative to a
 * folder the app does not know, no network) shows its description and address instead of
 * nothing, so it can still be seen, selected and deleted.
 */
function pictureView(node: PMNode): { dom: HTMLElement; update(n: PMNode): boolean } {
  const dom = document.createElement('span')
  dom.className = 'mw-image'
  const src = String(node.attrs.src ?? '')
  const alt = String(node.attrs.alt ?? '')
  const img = document.createElement('img')
  img.src = src
  img.alt = alt
  img.draggable = false
  img.addEventListener('error', () => {
    dom.classList.add('broken')
    dom.textContent = `🖼 ${alt || 'Picture'} (cannot be shown: ${src || 'no address'})`
    dom.title = src
  })
  dom.appendChild(img)
  // a changed picture is drawn again
  return { dom, update: (n) => n === node }
}

export interface EditorOptions {
  /** Ctrl+K: the formatting bar asks for a link address */
  onLinkShortcut?: () => void
}

export function createEditor(
  parent: HTMLElement,
  cb: () => EditorCallbacks,
  opts: EditorOptions = {},
  initialText = ''
): EditorController {
  let cache: { doc: PMNode; markdown: string; map: PosMap } | null = null
  /** the article's Markdown and its map, worked out once per document */
  const current = (): { markdown: string; map: PosMap } => {
    const doc = editor.state.doc
    if (!cache || cache.doc !== doc) {
      const r = docToMarkdown(doc.toJSON() as NodeJSON)
      cache = { doc, markdown: r.markdown, map: r.map }
    }
    return cache
  }

  const shortcuts = Extension.create({
    name: 'mwShortcuts',
    addKeyboardShortcuts() {
      return {
        'Mod-k': () => {
          opts.onLinkShortcut?.()
          return true
        }
      }
    },
    addProseMirrorPlugins: () => [highlights]
  })

  const selectionRange = (): Range & { text: string } => {
    const { markdown, map } = current()
    const s = editor.state.selection
    let from = map.toMarkdown(s.from, s.empty ? -1 : 1)
    const to = s.empty ? from : Math.max(from, map.toMarkdown(s.to, -1))
    // A selection from the start of a heading or list item on into the next lines takes the
    // line's mark (## , - , 1. ) too, so an AI edit sees and keeps what kind of line it is.
    if (!s.empty) {
      const lineStart = markdown.lastIndexOf('\n', from - 1) + 1
      const lineEnd = markdown.indexOf('\n', from)
      if (
        lineEnd >= 0 &&
        to > lineEnd &&
        /^(#{1,6} |[-*+] |\d{1,3}[.)] )$/.test(markdown.slice(lineStart, from))
      )
        from = lineStart
    }
    return { from, to, text: markdown.slice(from, to) }
  }

  const editor: Editor = new Editor({
    element: parent,
    extensions: [
      // the same document, with pictures drawn by pictureView
      ...documentExtensions().map((ext) =>
        ext.name === 'image'
          ? (ext as typeof Image).extend({
              addNodeView:
                () =>
                ({ node }) =>
                  pictureView(node)
            })
          : ext
      ),
      shortcuts
    ],
    content: markdownToDoc(initialText),
    editorProps: {
      attributes: {
        class: 'article',
        spellcheck: 'false',
        'aria-label': 'Article',
        'aria-multiline': 'true'
      },
      // HTML from Word, Google Docs and web pages is tidied into what the article can hold
      transformPastedHTML: (html) => cleanHtmlString(html),
      // plain text is read as Markdown (as from an AI chat's copy button); Ctrl+Shift+V pastes
      // it as it is
      clipboardTextParser: (text, _ctx, plain) =>
        (plain ? null : markdownSlice(text, editor.schema)) as Slice,
      handlePaste: (view, e) => {
        // code editors put plain lines in <div>s: their text (often Markdown) is the better copy
        const html = e.clipboardData?.getData('text/html') ?? ''
        const text = e.clipboardData?.getData('text/plain') ?? ''
        if (!html || !text || isFormattedHtml(html)) return false
        if (view.state.selection.$from.parent.type.spec.code) return false
        view.dispatch(
          view.state.tr
            .replaceSelection(markdownSlice(text, view.state.schema))
            .setMeta('uiEvent', 'paste')
            .scrollIntoView()
        )
        return true
      },
      handleDOMEvents: {
        contextmenu: (view, e) => {
          const at = view.posAtCoords({ left: e.clientX, top: e.clientY })
          if (!at) return false
          cb().onContextMenu(current().map.toMarkdown(at.pos, -1), e.clientX, e.clientY)
          return false
        }
      }
    }
  })

  editor.on('transaction', ({ transaction }) => {
    if (transaction.docChanged) {
      cb().onDocChange(current().markdown)
      cb().onNeedScan()
    }
    if (transaction.docChanged || transaction.selectionSet) cb().onSelectionChange(selectionRange())
  })

  /** Markdown range → a document range that covers the same characters. */
  const toDocRange = (r: Range): { from: number; to: number } => {
    const { map } = current()
    if (r.from === r.to) {
      const p = map.toDoc(r.from, -1)
      return { from: p, to: p }
    }
    const from = map.toDoc(r.from, 1)
    return { from, to: Math.max(from, map.toDoc(r.to, -1)) }
  }

  const select = (doc: PMNode, from: number, to: number): Selection => {
    const size = doc.content.size
    const a = doc.resolve(Math.min(Math.max(0, from), size))
    const b = doc.resolve(Math.min(Math.max(0, to), size))
    return TextSelection.between(a, b)
  }

  const decorations = (ranges: Range[], cls: (r: Range) => string): Decoration[] =>
    ranges
      .map((r) => ({ r, d: toDocRange(r) }))
      .filter(({ d }) => d.to > d.from)
      .map(({ r, d }) => Decoration.inline(d.from, d.to, { class: cls(r) }))

  const ctrl: EditorController = {
    editor,
    getText: () => current().markdown,
    setText(text) {
      const doc = editor.schema.nodeFromJSON(markdownToDoc(text))
      // a new state: undo history starts again, as when a file is opened
      editor.view.updateState(
        EditorState.create({ doc, plugins: editor.state.plugins, schema: editor.schema })
      )
      const md = current().markdown
      cb().onDocChange(md)
      cb().onNeedScan()
      cb().onSelectionChange(selectionRange())
    },
    applyText(text, sel) {
      const next = editor.schema.nodeFromJSON(markdownToDoc(text))
      const tr = editor.state.tr
      const change = docChange(tr.doc, next)
      if (change) {
        tr.replace(change.from, change.to, change.slice)
        // a replacement ProseMirror had to fit differently: take the new document whole
        if (!tr.doc.eq(next)) tr.replaceWith(0, tr.doc.content.size, next.content)
      }
      if (sel) {
        const r = docToMarkdown(tr.doc.toJSON() as NodeJSON).map
        const from = sel.from === sel.to ? r.toDoc(sel.from, -1) : r.toDoc(sel.from, 1)
        const to = sel.from === sel.to ? from : Math.max(from, r.toDoc(sel.to, -1))
        tr.setSelection(select(tr.doc, from, to))
      }
      if (!change && !sel) return
      editor.view.dispatch(tr.scrollIntoView())
    },
    getSelection() {
      const { from, to } = selectionRange()
      return { from, to }
    },
    setSelection(from, to) {
      const r = toDocRange({ from, to })
      const tr = editor.state.tr.setSelection(select(editor.state.doc, r.from, r.to))
      editor.view.dispatch(tr.scrollIntoView())
    },
    setMisspelled(ranges, forText) {
      if (current().markdown !== forText) return false // the text moved on: result is stale
      const meta: MarksMeta = { spell: decorations(ranges, () => 'mw-misspelled') }
      editor.view.dispatch(editor.state.tr.setMeta(marksKey, meta).setMeta('addToHistory', false))
      return true
    },
    setKeywordMarks(marks: KeywordMark[]) {
      const meta: MarksMeta = {
        keywords: decorations(marks, (r) =>
          (r as KeywordMark).main ? 'mw-keyword mw-keyword-main' : 'mw-keyword'
        )
      }
      editor.view.dispatch(editor.state.tr.setMeta(marksKey, meta).setMeta('addToHistory', false))
    },
    coordsAt(pos) {
      try {
        return editor.view.coordsAtPos(current().map.toDoc(pos, 1))
      } catch {
        return null
      }
    },
    undo: () => editor.commands.undo(),
    redo: () => editor.commands.redo(),
    focus: () => {
      editor.commands.focus()
    },
    destroy: () => editor.destroy()
  }
  return ctrl
}
