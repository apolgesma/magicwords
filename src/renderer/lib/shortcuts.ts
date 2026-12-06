/** The keyboard shortcuts, as listed on the Keyboard shortcuts screen. */
export interface Shortcut {
  keys: string
  what: string
}

export const SHORTCUTS: Array<{ group: string; items: Shortcut[] }> = [
  {
    group: 'Files',
    items: [
      { keys: 'Ctrl+O', what: 'Open an article (.txt .docx .doc .rtf .md)' },
      { keys: 'Ctrl+S', what: 'Save the spintax as a text file' },
      { keys: 'Ctrl+Shift+S', what: 'Save to the library (the current project)' },
      { keys: 'Ctrl+E', what: 'Export as Word, web page, Markdown, plain text or [spin] tags' }
    ]
  },
  {
    group: 'Spinning',
    items: [
      { keys: 'Ctrl+Shift+F', what: 'Fast spin on or off' },
      { keys: 'Tab / Shift+Tab', what: 'Next / previous word that can be spun (Fast spin on)' },
      { keys: 'F1', what: 'Spin window for the selected word' },
      { keys: 'Ctrl+R', what: 'Preview a rewritten version' },
      { keys: 'Click', what: 'Remove a spin (Remove spins on)' },
      { keys: 'Ctrl+Click', what: 'Remove only the clicked option (Remove spins on)' }
    ]
  },
  {
    group: 'Editing',
    items: [
      { keys: 'Ctrl+Z', what: 'Undo' },
      { keys: 'Ctrl+Y / Ctrl+Shift+Z', what: 'Redo' },
      { keys: 'Ctrl+A', what: 'Select all' },
      { keys: 'Ctrl+X / Ctrl+C / Ctrl+V', what: 'Cut / copy / paste' }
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
