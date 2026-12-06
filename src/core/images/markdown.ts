/**
 * Pictures in an article are Markdown images, `![alt text](address)`, on a line of their own,
 * optionally followed by a credit line. These helpers write that line, choose where it goes,
 * and find or change the addresses when an article is exported.
 */
import { parse } from '../spintax/parse'

/** the same pattern the document model and the SEO checks read */
const IMAGE = /!\[([^\]\n]*)\]\(([^)\n]*)\)/g

/** Alt text on one line, without the brackets that would end it or spin syntax that would split it. */
export function cleanAlt(alt: string): string {
  return alt
    .replace(/[[\]{}|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300)
}

/** An address that cannot break out of `( )`: spaces and brackets are percent-encoded. */
export function cleanSrc(src: string): string {
  // encodeURIComponent leaves ( and ) alone, so every character is encoded by its code
  return src
    .trim()
    .replace(
      /[\s()<>"{}|]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`
    )
}

export function imageMarkdown(alt: string, src: string): string {
  return `![${cleanAlt(alt)}](${cleanSrc(src)})`
}

/** The lines to insert: the image, then its credit (if any) on the next line. */
export function imageBlock(alt: string, src: string, credit?: string): string {
  return credit ? `${imageMarkdown(alt, src)}\n${credit}` : imageMarkdown(alt, src)
}

/**
 * Put a block in its own paragraph after the line that holds `pos` (or at `pos` when that line is
 * empty), never inside a spin group. Returns the new text and where the block now is.
 */
export function insertBlock(
  text: string,
  pos: number,
  block: string
): { text: string; from: number; to: number } {
  let at = Math.max(0, Math.min(pos, text.length))
  const lineStart = text.lastIndexOf('\n', at - 1) + 1
  const nl = text.indexOf('\n', at)
  const lineEnd = nl < 0 ? text.length : nl
  const emptyLine = text.slice(lineStart, lineEnd).trim() === ''
  at = emptyLine ? lineStart : lineEnd
  // a spin group can run over several lines: go past its end
  for (const n of parse(text).nodes) {
    if (n.type === 'spin' && n.start < at && at < n.end) at = n.end
  }
  const before = text.slice(0, at)
  const after = text.slice(at)
  // a blank line on each side, without piling up extra ones
  const lead =
    before === '' ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const tail =
    after === '' ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n'
  const from = before.length + lead.length
  return { text: before + lead + block + tail + after, from, to: from + block.length }
}

/** a picture stored on this computer rather than on the web */
export const isLocalSrc = (src: string): boolean => /^file:\/\//i.test(src.trim())

/** Every image address in the text, each once, in order. */
export function imageSources(text: string): string[] {
  const seen = new Set<string>()
  for (const m of text.matchAll(IMAGE)) {
    const src = (m[2] as string).trim()
    if (src) seen.add(src)
  }
  return [...seen]
}

/** Change image addresses; any not in `map` stay as they are. */
export function replaceImageSources(text: string, map: Map<string, string>): string {
  return text.replace(IMAGE, (whole, alt: string, src: string) => {
    const to = map.get(src.trim())
    return to === undefined ? whole : `![${alt}](${to})`
  })
}
