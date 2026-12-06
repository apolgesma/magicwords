import type { MenuItemConstructorOptions } from 'electron'
import type { AppCommand } from '../shared/api'

export interface MenuOptions {
  isMac: boolean
  /** development build: adds Reload and the developer tools */
  dev: boolean
  send(command: AppCommand): void
  openLog(): void
}

/**
 * The menu bar. Shortcuts are shown here but handled by the page (registerAccelerator: false),
 * so a key does the same thing whether the menu is open or not, and is never handled twice on
 * Windows and Linux. (macOS always registers menu shortcuts; the page ignores the repeat.)
 */
export function menuTemplate(o: MenuOptions): MenuItemConstructorOptions[] {
  const cmd = (
    label: string,
    command: AppCommand,
    accelerator?: string
  ): MenuItemConstructorOptions => ({
    id: command,
    label,
    accelerator,
    registerAccelerator: false,
    click: () => o.send(command)
  })
  const sep: MenuItemConstructorOptions = { type: 'separator' }

  const appMenu: MenuItemConstructorOptions = {
    label: 'MagicWords',
    submenu: [
      cmd('About MagicWords', 'about'),
      sep,
      cmd('Settings…', 'settings', 'CmdOrCtrl+,'),
      sep,
      { role: 'services' },
      sep,
      { role: 'hide' },
      { role: 'hideOthers' },
      { role: 'unhide' },
      sep,
      { role: 'quit' }
    ]
  }

  const file: MenuItemConstructorOptions = {
    label: '&File',
    submenu: [
      cmd('New from a format…', 'formats'),
      cmd('Open…', 'open', 'CmdOrCtrl+O'),
      cmd('Replace with clipboard text', 'paste'),
      sep,
      cmd('Save as text…', 'save', 'CmdOrCtrl+S'),
      cmd('Save to library', 'saveLibrary', 'CmdOrCtrl+Shift+S'),
      cmd('Export…', 'export', 'CmdOrCtrl+E'),
      sep,
      ...(o.isMac
        ? [{ role: 'close' } as MenuItemConstructorOptions]
        : [cmd('Settings…', 'settings', 'Ctrl+,'), sep, { role: 'quit', label: 'E&xit' } as const])
    ]
  }

  const edit: MenuItemConstructorOptions = {
    label: '&Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      sep,
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'selectAll' }
    ]
  }

  const tools: MenuItemConstructorOptions = {
    label: '&Tools',
    submenu: [
      cmd('Fast spin on/off', 'fastSpin', 'CmdOrCtrl+Shift+F'),
      cmd('Rewrite…', 'rewrite', 'CmdOrCtrl+R'),
      cmd('Mass rewrite…', 'massRewrite'),
      sep,
      cmd('New article with Claude…', 'newArticle'),
      cmd('AI settings…', 'aiSettings'),
      cmd('Paid checks…', 'paidChecks')
    ]
  }

  const view: MenuItemConstructorOptions = {
    label: '&View',
    submenu: [
      cmd('Show or hide the library', 'toggleLibrary'),
      sep,
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      sep,
      { role: 'togglefullscreen' },
      // Reload would throw away unsaved work, so only developers get it
      ...(o.dev ? [sep, { role: 'reload' } as const, { role: 'toggleDevTools' } as const] : [])
    ]
  }

  const help: MenuItemConstructorOptions = {
    role: 'help',
    label: '&Help',
    submenu: [
      cmd('Keyboard shortcuts', 'shortcuts', 'CmdOrCtrl+/'),
      { id: 'openLog', label: 'Open the error log', click: () => o.openLog() },
      sep,
      cmd('Licences', 'licences'),
      ...(o.isMac ? [] : [cmd('About MagicWords', 'about')])
    ]
  }

  return [...(o.isMac ? [appMenu] : []), file, edit, tools, view, help]
}
