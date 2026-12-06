import { BrowserWindow, dialog } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { copyFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDocument } from '../core/export/document'
import { renderHtmlDocument, renderPlainText } from '../core/export/render'
import { toSpinTags } from '../core/spintax'
import type { PageMeta } from '../core/seo/types'
import { imageSources, isLocalSrc, replaceImageSources } from '../core/images/markdown'
import { buildDocx } from './export/docx'
import type { LoadedImage } from './images/service'
import { safeFileName } from './reportExport'

import { EXPORT_FORMATS, type ExportFormat } from '../core/export/formats'

export { EXPORT_FORMATS, type ExportFormat }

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

export interface ExportDeps {
  /** fetches the picture at an image address, for putting it inside a Word file */
  loadImage?(src: string): Promise<LoadedImage | null>
}

/** Fetch every picture of the article, a few at a time. Missing ones are left out. */
async function loadImages(
  text: string,
  load: (src: string) => Promise<LoadedImage | null>
): Promise<Map<string, LoadedImage>> {
  const srcs = imageSources(text).slice(0, 100)
  const out = new Map<string, LoadedImage>()
  for (let i = 0; i < srcs.length; i += 4) {
    const batch = srcs.slice(i, i + 4)
    const got = await Promise.all(batch.map((src) => load(src)))
    batch.forEach((src, j) => {
      const img = got[j]
      if (img) out.set(src, img)
    })
  }
  return out
}

/** The file contents for one export. Pure apart from building the Word file. */
export async function buildExport(
  req: ArticleExportRequest,
  deps: ExportDeps = {}
): Promise<Buffer | string> {
  if (req.format === 'md') return req.text.endsWith('\n') ? req.text : req.text + '\n'
  if (req.format === 'spintags') return toSpinTags(req.text)
  const blocks = parseDocument(req.text)
  if (req.format === 'txt') return renderPlainText(blocks)
  const opts = { fallbackTitle: req.title, meta: req.meta }
  if (req.format === 'html') return renderHtmlDocument(blocks, opts)
  const images = deps.loadImage ? await loadImages(req.text, deps.loadImage) : undefined
  return buildDocx(blocks, { ...opts, images })
}

/**
 * A web page or Markdown file cannot reach pictures kept on this computer once it is moved, so
 * they are copied into a folder next to the export ("article-images") and linked from there.
 * Returns the text with the new addresses.
 */
export async function copyLocalImages(text: string, outPath: string): Promise<string> {
  const local = imageSources(text).filter(isLocalSrc)
  if (local.length === 0) return text
  const folder = `${basename(outPath, extname(outPath))}-images`
  const dir = join(dirname(outPath), folder)
  const map = new Map<string, string>()
  const used = new Set<string>()
  for (const src of local) {
    let from: string
    try {
      from = fileURLToPath(src)
    } catch {
      continue
    }
    if (!existsSync(from)) continue
    const ext = extname(from)
    const stem = basename(from, ext)
    let name = basename(from)
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${stem}-${i}${ext}`
    used.add(name.toLowerCase())
    mkdirSync(dir, { recursive: true })
    await copyFile(from, join(dir, name))
    map.set(src, `${encodeURIComponent(folder)}/${encodeURIComponent(name)}`)
  }
  return replaceImageSources(text, map)
}

/** The suggested file name for an export, safe on every system. */
export function exportFileName(req: Pick<ArticleExportRequest, 'format' | 'name'>): string {
  const f = FORMAT[req.format]
  return safeFileName(`${req.name || 'article'}${f.suffix}`, f.ext, 'article')
}

/** Asks where to save (or uses the self-test folder) and writes the file. Null if cancelled. */
export async function exportArticle(
  opts: { parent?: BrowserWindow; fixedFolder?: string } & ExportDeps,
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
  const text =
    req.format === 'html' || req.format === 'md' ? await copyLocalImages(req.text, path) : req.text
  const content = await buildExport({ ...req, text }, opts)
  await writeFile(path, content, typeof content === 'string' ? 'utf8' : undefined)
  return path
}
