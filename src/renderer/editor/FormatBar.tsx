import type { Editor } from '@tiptap/core'
import { useEffect, useReducer, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { keyLabel } from '../lib/shortcuts'

interface Props {
  editor: Editor
  /** the link box is open (Ctrl+K opens it too) */
  linkOpen: boolean
  setLinkOpen(open: boolean): void
}

type Block = 'p' | '1' | '2' | '3' | '4'

function FmtBtn(p: {
  label: ReactNode
  title: string
  active?: boolean
  disabled?: boolean
  onClick(): void
  wide?: boolean
}): ReactElement {
  return (
    <button
      className={`fmt${p.active ? ' on' : ''}${p.wide ? ' wide' : ''}`}
      title={p.title}
      aria-label={p.title}
      aria-pressed={p.active === undefined ? undefined : p.active}
      disabled={p.disabled}
      // keep the cursor in the article
      onMouseDown={(e) => e.preventDefault()}
      onClick={p.onClick}
    >
      {p.label}
    </button>
  )
}

/** Formatting for the article: block style, marks, link, lists and tables. */
export function FormatBar({ editor, linkOpen, setLinkOpen }: Props): ReactElement {
  // the bar shows the formatting at the cursor: redraw on every change
  const [, redraw] = useReducer((x: number) => x + 1, 0)
  useEffect(() => {
    editor.on('transaction', redraw)
    return () => {
      editor.off('transaction', redraw)
    }
  }, [editor])

  const chain = (): ReturnType<Editor['chain']> => editor.chain().focus()
  const is = (name: string, attrs?: Record<string, unknown>): boolean =>
    editor.isActive(name, attrs)
  const inCode = is('codeBlock')
  const inTable = is('table')

  let block: Block = 'p'
  for (const level of [1, 2, 3, 4] as const)
    if (is('heading', { level })) block = String(level) as Block

  const setBlock = (b: Block): void => {
    if (b === 'p') chain().setParagraph().run()
    else
      chain()
        .setHeading({ level: Number(b) as 1 | 2 | 3 | 4 })
        .run()
  }

  return (
    <div className="format-bar" role="toolbar" aria-label="Formatting">
      <select
        className="fmt-block"
        aria-label="Text style"
        title="Text style"
        value={block}
        disabled={inCode}
        onChange={(e) => setBlock(e.target.value as Block)}
      >
        <option value="p">Normal text</option>
        <option value="1">Title</option>
        <option value="2">Heading</option>
        <option value="3">Subheading</option>
        <option value="4">Small heading</option>
      </select>
      <span className="fmt-sep" />
      <FmtBtn
        label={<b>B</b>}
        title={`Bold (${keyLabel('Ctrl+B')})`}
        active={is('bold')}
        disabled={inCode}
        onClick={() => chain().toggleBold().run()}
      />
      <FmtBtn
        label={<i>I</i>}
        title={`Italic (${keyLabel('Ctrl+I')})`}
        active={is('italic')}
        disabled={inCode}
        onClick={() => chain().toggleItalic().run()}
      />
      <FmtBtn
        label={<s>S</s>}
        title={`Strikethrough (${keyLabel('Ctrl+Shift+X')})`}
        active={is('strike')}
        disabled={inCode}
        onClick={() => chain().toggleStrike().run()}
      />
      <FmtBtn
        label={<code>{'<>'}</code>}
        title={`Code (${keyLabel('Ctrl+`')})`}
        active={is('code')}
        disabled={inCode}
        onClick={() => chain().toggleCode().run()}
      />
      <FmtBtn
        label="🔗"
        title={`Link (${keyLabel('Ctrl+K')})`}
        active={is('link') || linkOpen}
        disabled={inCode}
        onClick={() => setLinkOpen(!linkOpen)}
      />
      <span className="fmt-sep" />
      <FmtBtn
        label="• List"
        wide
        title={`Bulleted list (${keyLabel('Ctrl+Shift+8')})`}
        active={is('bulletList')}
        disabled={inCode || inTable}
        onClick={() => chain().toggleBulletList().run()}
      />
      <FmtBtn
        label="1. List"
        wide
        title={`Numbered list (${keyLabel('Ctrl+Shift+7')})`}
        active={is('orderedList')}
        disabled={inCode || inTable}
        onClick={() => chain().toggleOrderedList().run()}
      />
      <FmtBtn
        label="▦ Table"
        wide
        title="Insert a table"
        disabled={inCode || inTable}
        onClick={() => insertTableAfter(editor)}
      />
      <span className="fmt-sep" />
      <FmtBtn
        label="Clear"
        wide
        title="Clear the formatting of the selection"
        onClick={() => chain().unsetAllMarks().clearNodes().run()}
      />
      {inTable && (
        <span className="fmt-table" role="group" aria-label="Table">
          <span className="fmt-sep" />
          <FmtBtn
            label="+ Row"
            wide
            title="Add a row below"
            onClick={() => chain().addRowAfter().run()}
          />
          <FmtBtn
            label="+ Column"
            wide
            title="Add a column to the right"
            onClick={() => chain().addColumnAfter().run()}
          />
          <FmtBtn
            label="− Row"
            wide
            title="Delete this row"
            onClick={() => chain().deleteRow().run()}
          />
          <FmtBtn
            label="− Column"
            wide
            title="Delete this column"
            onClick={() => chain().deleteColumn().run()}
          />
          <FmtBtn
            label="Delete table"
            wide
            title="Delete the whole table"
            onClick={() => chain().deleteTable().run()}
          />
        </span>
      )}
      {linkOpen && <LinkBox editor={editor} onClose={() => setLinkOpen(false)} />}
    </div>
  )
}

/**
 * A 3 × 3 table with a header row, placed after the paragraph, heading or list the cursor is in
 * (not splitting it), with the cursor in the first cell.
 */
function insertTableAfter(editor: Editor): void {
  const { $from } = editor.state.selection
  const at = $from.depth >= 1 ? $from.after(1) : $from.pos
  const cell = (type: string): Record<string, unknown> => ({
    type,
    content: [{ type: 'paragraph' }]
  })
  const row = (type: string): Record<string, unknown> => ({
    type: 'tableRow',
    content: [cell(type), cell(type), cell(type)]
  })
  editor
    .chain()
    .focus()
    .insertContentAt(at, {
      type: 'table',
      content: [row('tableHeader'), row('tableCell'), row('tableCell')]
    })
    // table, row, cell and paragraph each open one position before the first cell's text
    .setTextSelection(at + 4)
    .run()
}

/** Add, change or remove the link at the cursor. */
function LinkBox({ editor, onClose }: { editor: Editor; onClose(): void }): ReactElement {
  const current = String(editor.getAttributes('link').href ?? '')
  const [href, setHref] = useState(current)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])

  const apply = (): void => {
    const url = href.trim()
    if (!url) return remove()
    const { empty } = editor.state.selection
    if (empty && !editor.isActive('link')) {
      // nothing selected: the address itself becomes the link text
      editor
        .chain()
        .focus()
        .insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] })
        .run()
    } else editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run()
    onClose()
  }
  const remove = (): void => {
    editor.chain().focus().extendMarkRange('link').unsetLink().run()
    onClose()
  }

  return (
    <div className="link-box" role="dialog" aria-label="Link">
      <input
        ref={input}
        type="url"
        value={href}
        placeholder="https://…"
        aria-label="Link address"
        onChange={(e) => setHref(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            apply()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onClose()
            editor.commands.focus()
          }
        }}
      />
      <button className="primary" onClick={apply}>
        {current ? 'Change' : 'Add link'}
      </button>
      {current && <button onClick={remove}>Remove link</button>}
      <button
        onClick={() => {
          onClose()
          editor.commands.focus()
        }}
      >
        Cancel
      </button>
    </div>
  )
}
