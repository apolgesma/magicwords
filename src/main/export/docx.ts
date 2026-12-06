import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ParagraphChild
} from 'docx'
import { documentTitle, type DocBlock, type Inline } from '../../core/export/document'
import type { PageMeta } from '../../core/seo/types'
import { fitWidth } from '../../core/images/info'
import type { LoadedImage } from '../images/service'

const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6
] as const

const MONO = 'Consolas'
const LINK_COLOUR = '2457C5'

/** the widest a picture is shown: the text width of an A4 or Letter page, in pixels at 96 dpi */
const PAGE_WIDTH_PX = 600

type Images = ReadonlyMap<string, LoadedImage>

function picture(src: string, alt: string, images: Images | undefined): ParagraphChild {
  const img = images?.get(src)
  // Word takes PNG, JPEG and GIF; anything else, or a picture that could not be fetched,
  // leaves a note where it goes
  if (!img || img.info.type === 'webp')
    return new TextRun({ text: `[Image: ${alt || src}]`, italics: true, color: '667085' })
  return new ImageRun({
    type: img.info.type,
    data: img.data,
    transformation: fitWidth(img.info, PAGE_WIDTH_PX),
    altText: { name: alt.slice(0, 100) || 'Picture', description: alt, title: alt }
  })
}

function runs(inlines: Inline[], images?: Images): ParagraphChild[] {
  const out: ParagraphChild[] = []
  for (const r of inlines) {
    if (r.br) {
      out.push(new TextRun({ text: '', break: 1 }))
    } else if (r.image) {
      out.push(picture(r.image.src, r.text, images))
    } else {
      const run = new TextRun({
        text: r.text,
        bold: r.bold,
        italics: r.italic,
        strike: r.strike,
        font: r.code ? MONO : undefined,
        ...(r.href ? { color: LINK_COLOUR, underline: {} } : {})
      })
      out.push(r.href ? new ExternalHyperlink({ link: r.href, children: [run] }) : run)
    }
  }
  return out
}

const border = { style: BorderStyle.SINGLE, size: 4, color: 'C9D0DB' }

function table(b: Extract<DocBlock, { type: 'table' }>): Table {
  const width = Math.max(b.header.length, ...b.rows.map((r) => r.length), 1)
  const row = (cells: Inline[][], header: boolean): TableRow =>
    new TableRow({
      tableHeader: header,
      children: Array.from(
        { length: width },
        (_, i) =>
          new TableCell({
            shading: header ? { fill: 'F0F2F5' } : undefined,
            borders: { top: border, bottom: border, left: border, right: border },
            children: [
              new Paragraph({
                children: runs((cells[i] ?? []).map((c) => (header ? { ...c, bold: true } : c)))
              })
            ]
          })
      )
    })
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [row(b.header, true), ...b.rows.map((r) => row(r, false))]
  })
}

/** The article as a Word document. Lists, headings, links and tables become real Word ones. */
export async function buildDocx(
  blocks: DocBlock[],
  opts: {
    fallbackTitle: string
    meta?: Partial<PageMeta>
    /** pictures fetched beforehand, by image address; others become a note */
    images?: Images
  }
): Promise<Buffer> {
  const images = opts.images
  const meta = opts.meta ?? {}
  // every numbered list starts again at its own first number
  const ordered = blocks.filter(
    (b): b is Extract<DocBlock, { type: 'list' }> => b.type === 'list' && b.ordered
  )
  const children: Array<Paragraph | Table> = []
  let listNo = 0
  for (const b of blocks) {
    if (b.type === 'heading') {
      children.push(
        new Paragraph({
          heading: HEADINGS[Math.min(b.level, 6) - 1],
          children: runs(b.inlines, images)
        })
      )
    } else if (b.type === 'paragraph') {
      children.push(new Paragraph({ children: runs(b.inlines, images), spacing: { after: 160 } }))
    } else if (b.type === 'code') {
      b.text.split('\n').forEach((line) =>
        children.push(
          new Paragraph({
            shading: { fill: 'F0F2F5' },
            spacing: { after: 0 },
            children: [new TextRun({ text: line, font: MONO, size: 20 })]
          })
        )
      )
      children.push(new Paragraph({ children: [] }))
    } else if (b.type === 'list') {
      const ref = b.ordered ? `ol-${listNo++}` : null
      for (const item of b.items) {
        children.push(
          new Paragraph({
            children: runs(item, images),
            ...(ref ? { numbering: { reference: ref, level: 0 } } : { bullet: { level: 0 } })
          })
        )
      }
    } else {
      children.push(table(b), new Paragraph({ children: [] }))
    }
  }

  const doc = new Document({
    title: meta.metaTitle?.trim() || documentTitle(blocks) || opts.fallbackTitle,
    description: meta.metaDescription?.trim() || undefined,
    creator: meta.author?.trim() || 'MagicWords',
    numbering: {
      config: ordered.map((b, i) => ({
        reference: `ol-${i}`,
        levels: [
          {
            level: 0,
            format: LevelFormat.DECIMAL,
            text: '%1.',
            start: b.start,
            alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: 720, hanging: 360 } } }
          }
        ]
      }))
    },
    sections: [{ children }]
  })
  return Packer.toBuffer(doc)
}
