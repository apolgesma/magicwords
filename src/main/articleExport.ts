import { BrowserWindow, dialog } from 'electron'
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseDocument } from '../core/export/document'
import { renderHtmlDocument, renderPlainText } from '../core/export/render'
import { toSpinTags } from '../core/spintax'
import type { PageMeta } from '../core/seo/types'
import { buildDocx } from './export/docx'
import { safeFileName } from './reportExport'

export const EXPORT_FORMATS = ['docx', 'html', 'md', 'txt', 'spintags'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

const FORMAT: Record<ExportFormat, { ext: string; suffix: string; filter: string }> = {
  docx: { ext: 'docx', suffix: '', filter: 'Word document' },
  html: { ext: 'html', suffix: '', filter: 'Web page' },
  md: { ext: 'md', suffix: '', filter: 'Markdown' },
  txt: { ext: 'txt', suffix: '', filter: 'Text' },
  spintags: { ext: 'txt', suffix: '-spin-tags', filter: 'Text' }
}

export interface ArticleExportRequest {
  format: ExportFormat
  /** file name to suggest, without extension */
  name: string
  /** the text to export, already chosen by the page (original, a version, or the spintax) */
  text: string
  /** the article's title, used when it has no # heading and no title tag */
  title: string
  meta?: Partial<PageMeta>
}

/** The file contents for one export. Pure apart from building the Word file. */
export async function buildExport(req: ArticleExportRequest): Promise<Buffer | string> {
  if (req.format === 'md') return req.text.endsWith('\n') ? req.text : req.text + '\n'
  if (req.format === 'spintags') return toSpinTags(req.text)
  const blocks = parseDocument(req.text)
  if (req.format === 'txt') return renderPlainText(blocks)
  const opts = { fallbackTitle: req.title, meta: req.meta }
  if (req.format === 'html') return renderHtmlDocument(blocks, opts)
  return buildDocx(blocks, opts)
}

/** The suggested file name for an export, safe on every system. */
export function exportFileName(req: Pick<ArticleExportRequest, 'format' | 'name'>): string {
  const f = FORMAT[req.format]
  return safeFileName(`${req.name || 'article'}${f.suffix}`, f.ext, 'article')
}

/** Asks where to save (or uses the self-test folder) and writes the file. Null if cancelled. */
export async function exportArticle(
  opts: { parent?: BrowserWindow; fixedFolder?: string },
  req: ArticleExportRequest
): Promise<string | null> {
  const file = exportFileName(req)
  let path: string
  if (opts.fixedFolder) {
    mkdirSync(opts.fixedFolder, { recursive: true })
    path = join(opts.fixedFolder, file)
  } else {
    const f = FORMAT[req.format]
    const o: Electron.SaveDialogOptions = {
      defaultPath: file,
      filters: [
        { name: f.filter, extensions: [f.ext] },
        { name: 'All files', extensions: ['*'] }
      ]
    }
    const r = opts.parent
      ? await dialog.showSaveDialog(opts.parent, o)
      : await dialog.showSaveDialog(o)
    if (r.canceled || !r.filePath) return null
    path = r.filePath
  }
  const content = await buildExport(req)
  await writeFile(path, content, typeof content === 'string' ? 'utf8' : undefined)
  return path
}
