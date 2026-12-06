import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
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

function runs(inlines: Inline[]): ParagraphChild[] {
  const out: ParagraphChild[] = []
  for (const r of inlines) {
    if (r.br) {
      out.push(new TextRun({ text: '', break: 1 }))
    } else if (r.image) {
      // pictures are not downloaded: the document says where one goes
      out.push(
        new TextRun({ text: `[Image: ${r.text || r.image.src}]`, italics: true, color: '667085' })
      )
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
  opts: { fallbackTitle: string; meta?: Partial<PageMeta> }
): Promise<Buffer> {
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
        new Paragraph({ heading: HEADINGS[Math.min(b.level, 6) - 1], children: runs(b.inlines) })
      )
    } else if (b.type === 'paragraph') {
      children.push(new Paragraph({ children: runs(b.inlines), spacing: { after: 160 } }))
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
            children: runs(item),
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
