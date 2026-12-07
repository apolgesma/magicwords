import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { rtfToText } from '../core/text/rtf'

/** What the article opener accepts. */
export const ARTICLE_EXTENSIONS = [
  '.txt',
  '.text',
  '.md',
  '.spin',
  '.rtf',
  '.doc',
  '.docx',
  '.html',
  '.htm'
]
const MAX_BYTES = 20 * 1024 * 1024

export interface OpenedFile {
  path: string
  name: string
  /** the plain text (empty for a web page: read its html) */
  text: string
  /**
   * The formatting, as HTML, for .docx and .html files: the app reads it into the article's
   * Markdown (src/core/doc/html.ts).
   */
  html?: string
  /** the file's address, for the relative links and pictures of a web page */
  base?: string
}

export interface ReadOptions {
  /** where the pictures in a .docx are saved; without one they are left out */
  pictureFolder?: string
}

export class FileError extends Error {}

function decodeText(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe)
    return buf.subarray(2).toString('utf16le')
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2))
    swapped.swap16()
    return swapped.toString('utf16le')
  }
  const start = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? 3 : 0
  const utf8 = buf.subarray(start).toString('utf8')
  // invalid UTF-8 means an old Windows text file: read it as Windows-1252 instead
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(buf.subarray(start)) : utf8
}

async function checkSize(path: string): Promise<void> {
  const s = await stat(path)
  if (!s.isFile()) throw new FileError('That is not a file.')
  if (s.size > MAX_BYTES) throw new FileError('That file is larger than 20 MB.')
}

const PICTURE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp'
}

/**
 * A Word file as HTML. Its pictures are saved beside the app's other pictures, named after the
 * file and their content, so opening the file again reuses them.
 */
async function wordHtml(path: string, folder: string | undefined): Promise<string> {
  const mammoth = await import('mammoth')
  const stem =
    basename(path, extname(path))
      .replace(/[^\w.-]+/g, '-')
      .slice(0, 60) || 'word'
  const convertImage = mammoth.images.imgElement(async (image) => {
    const ext = PICTURE_TYPES[image.contentType]
    if (!folder || !ext) return { src: '' } // left out: an empty address is not a picture
    const data = Buffer.from(await image.read('base64'), 'base64')
    const hash = createHash('sha256').update(data).digest('hex').slice(0, 12)
    await mkdir(folder, { recursive: true })
    const file = join(folder, `${stem}-${hash}.${ext}`)
    await writeFile(file, data)
    return { src: pathToFileURL(file).href }
  })
  return (await mammoth.convertToHtml({ path }, { convertImage })).value
}

/**
 * Read an article from .txt, .md, .spin, .rtf, .doc, .docx or .html: plain text, and for Word
 * and web pages their formatting as HTML too.
 */
export async function readArticleFile(path: string, opts: ReadOptions = {}): Promise<OpenedFile> {
  const ext = extname(path).toLowerCase()
  if (!ARTICLE_EXTENSIONS.includes(ext)) {
    throw new FileError(`MagicWords cannot open ${ext || 'this kind of'} files.`)
  }
  await checkSize(path)
  let text: string
  let html: string | undefined
  let base: string | undefined
  try {
    if (ext === '.docx') {
      const mammoth = await import('mammoth')
      text = (await mammoth.extractRawText({ path })).value.trimEnd() // mammoth adds blank lines
      html = await wordHtml(path, opts.pictureFolder)
    } else if (ext === '.doc') {
      const { default: WordExtractor } = await import('word-extractor')
      text = (await new WordExtractor().extract(path)).getBody().trimEnd()
    } else if (ext === '.rtf') {
      text = rtfToText((await readFile(path)).toString('latin1'))
    } else if (ext === '.html' || ext === '.htm') {
      html = decodeText(await readFile(path))
      base = pathToFileURL(path).href
      text = ''
    } else {
      text = decodeText(await readFile(path))
    }
  } catch (e) {
    if (e instanceof FileError) throw e
    throw new FileError(
      `Could not read ${basename(path)}: ${e instanceof Error ? e.message : String(e)}`
    )
  }
  const file: OpenedFile = { path, name: basename(path), text: text.replace(/\r\n?/g, '\n') }
  if (html !== undefined) file.html = html
  if (base) file.base = base
  return file
}

/** Read a CSV/text data file (templates, token lists). */
export async function readPlainFile(path: string): Promise<OpenedFile> {
  await checkSize(path)
  return { path, name: basename(path), text: decodeText(await readFile(path)) }
}

export async function writeTextFile(path: string, content: string): Promise<void> {
  await writeFile(path, content, 'utf8')
}
