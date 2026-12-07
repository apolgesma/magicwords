/** The keyboard shortcuts, as listed on the Keyboard shortcuts screen. */
export interface Shortcut {
  keys: string
  what: string
}

export const SHORTCUTS: Array<{ group: string; items: Shortcut[] }> = [
  {
    group: 'Files',
    items: [
      { keys: 'Ctrl+O', what: 'Open an article (.txt .docx .doc .rtf .md .html)' },
      { keys: 'Ctrl+S', what: 'Save the article as a text file' },
      { keys: 'Ctrl+Shift+S', what: 'Save to the library (the current project)' },
      { keys: 'Ctrl+E', what: 'Export as Word, web page, Markdown or plain text' }
    ]
  },
  {
    group: 'Writing',
    items: [{ keys: 'Ctrl+R', what: 'Rewrite the article with AI' }]
  },
  {
    group: 'Formatting',
    items: [
      { keys: 'Ctrl+B', what: 'Bold' },
      { keys: 'Ctrl+I', what: 'Italic' },
      { keys: 'Ctrl+Shift+X', what: 'Strikethrough' },
      { keys: 'Ctrl+`', what: 'Code' },
      { keys: 'Ctrl+K', what: 'Add or change a link' },
      { keys: 'Ctrl+Shift+8 / Ctrl+Shift+7', what: 'Bulleted / numbered list' },
      {
        keys: '## and a space',
        what: 'Typed at the start of a line: a heading (# title, ### sub)'
      },
      { keys: '- and a space', what: 'Typed at the start of a line: a bulleted list (1. numbered)' }
    ]
  },
  {
    group: 'Editing',
    items: [
      { keys: 'Ctrl+Z', what: 'Undo' },
      { keys: 'Ctrl+Y / Ctrl+Shift+Z', what: 'Redo' },
      { keys: 'Ctrl+A', what: 'Select all' },
      { keys: 'Ctrl+X / Ctrl+C / Ctrl+V', what: 'Cut / copy / paste (formatting comes along)' },
      { keys: 'Ctrl+Shift+V', what: 'Paste as plain text' }
    ]
  },
  {
    group: 'Windows',
    items: [
      { keys: 'Ctrl+,', what: 'Settings' },
      { keys: 'Ctrl+/', what: 'This list' },
      { keys: 'Esc', what: 'Close a window or popup' },
      { keys: 'Ctrl+= / Ctrl+- / Ctrl+0', what: 'Zoom in / out / reset' }
    ]
  }
]

export const IS_MAC = /Mac/i.test(navigator.platform)

/** Shown with ⌘ on a Mac, where Command takes the place of Ctrl. */
export const keyLabel = (keys: string): string => (IS_MAC ? keys.replace(/Ctrl\+/g, '⌘') : keys)
