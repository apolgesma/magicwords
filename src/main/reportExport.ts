import { BrowserWindow, dialog } from 'electron'
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { writeTextFile } from './files'

export type ReportFormat = 'html' | 'pdf'

/** Names Windows refuses for a file, whatever the extension. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

/** A file name that is safe on every system, with the given extension. */
export function safeFileName(name: string, ext: string, fallback: string): string {
  const raw = basename(name || fallback)
  const known = ['.txt', '.md', '.html', '.htm', '.docx', '.pdf', '.spin']
  const stem = known.includes(extname(raw).toLowerCase()) ? raw.slice(0, -extname(raw).length) : raw
  let base = [...stem]
    .filter((c) => c.charCodeAt(0) >= 32)
    .join('')
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, '') // Windows drops trailing dots and spaces
  if (RESERVED.test(base)) base = `${base}-file`
  return `${base || fallback}.${ext}`
}

export function reportFileName(name: string, format: ReportFormat): string {
  return safeFileName(name, format, 'quality-report')
}

/** Prints the report page to PDF in a window that is never shown and cannot run scripts. */
async function htmlToPdf(html: string): Promise<Buffer> {
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      javascript: false,
      contextIsolation: true,
      // its own throw-away session: the request blocking below must not touch the app window
      partition: `mw-report-${Date.now()}-${Math.random().toString(36).slice(2)}`
    }
  })
  try {
    // the page must not load anything: block every request except the page itself
    win.webContents.session.webRequest.onBeforeRequest((d, cb) =>
      cb({ cancel: !d.url.startsWith('data:') })
    )
    await win.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html).toString('base64')}`)
    return await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
  } finally {
    win.destroy()
  }
}

export interface ReportExportOptions {
  parent?: BrowserWindow
  /** the self-test writes here instead of asking */
  fixedFolder?: string
}

/** Saves the report as a web page or a PDF. Returns the path, or null if cancelled. */
export async function exportReport(
  opts: ReportExportOptions,
  html: string,
  name: string,
  format: ReportFormat
): Promise<string | null> {
  const file = reportFileName(name, format)
  let path: string
  if (opts.fixedFolder) {
    mkdirSync(opts.fixedFolder, { recursive: true })
    path = join(opts.fixedFolder, file)
  } else {
    const o: Electron.SaveDialogOptions = {
      defaultPath: file,
      filters:
        format === 'pdf'
          ? [{ name: 'PDF', extensions: ['pdf'] }]
          : [{ name: 'Web page', extensions: ['html'] }]
    }
    const r = opts.parent
      ? await dialog.showSaveDialog(opts.parent, o)
      : await dialog.showSaveDialog(o)
    if (r.canceled || !r.filePath) return null
    path = r.filePath
  }
  if (format === 'pdf') await writeFile(path, await htmlToPdf(html))
  else await writeTextFile(path, html)
  return path
}
