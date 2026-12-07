/**
 * What the editor's document may contain: exactly what MagicWords' Markdown can hold and the
 * checks can read. Headings, paragraphs with line breaks, bulleted and numbered lists (one
 * level, one paragraph per item), tables (one paragraph per cell), code blocks, pictures, and
 * bold, italic, struck-through, code and link marks.
 *
 * The node and mark names are TipTap's; src/core/doc/convert.ts writes documents in this shape.
 */
import type { AnyExtension } from '@tiptap/core'
import Code from '@tiptap/extension-code'
import Image from '@tiptap/extension-image'
import { ListItem } from '@tiptap/extension-list'
import Strike from '@tiptap/extension-strike'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import StarterKit from '@tiptap/starter-kit'

/** Only addresses typed in full become links, as a bare address does in the Markdown. */
const typedInFull = (url: string): boolean => /^https?:\/\/\S+$/i.test(url)

export function documentExtensions(): AnyExtension[] {
  return [
    StarterKit.configure({
      blockquote: false,
      horizontalRule: false,
      underline: false,
      listItem: false,
      // their shortcuts (Ctrl+E, Ctrl+Shift+S) are the app's Export and Save to library
      code: false,
      strike: false,
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        shouldAutoLink: typedInFull
      }
    }),
    Code.extend({
      addKeyboardShortcuts() {
        return { 'Mod-`': () => this.editor.commands.toggleCode() }
      }
    }),
    Strike.extend({
      addKeyboardShortcuts() {
        return { 'Mod-Shift-x': () => this.editor.commands.toggleStrike() }
      }
    }),
    ListItem.extend({ content: 'paragraph' }),
    Image.extend({
      // read as written: TipTap would turn a description such as ".2" into the number 0.2
      addAttributes() {
        const asText = (name: string) => ({
          default: null,
          parseHTML: (el: HTMLElement) => el.getAttribute(name)
        })
        return {
          ...this.parent?.(),
          src: asText('src'),
          alt: asText('alt'),
          title: asText('title')
        }
      }
    }).configure({ inline: true, allowBase64: false }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader.extend({ content: 'paragraph' }),
    TableCell.extend({ content: 'paragraph' })
  ]
}
