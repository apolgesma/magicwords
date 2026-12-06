/**
 * Renders the document model as a web page or as plain text. Everything taken from the article
 * is escaped; only http(s) and mailto links survive (see `safeUrl`).
 */
import type { PageMeta } from '../seo/types'
import { documentTitle, type DocBlock, type Inline } from './document'

export const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

function inlineHtml(runs: Inline[]): string {
  return runs
    .map((r) => {
      if (r.br) return '<br />'
      if (r.image) return `<img src="${escapeHtml(r.image.src)}" alt="${escapeHtml(r.text)}" />`
      let h = escapeHtml(r.text)
      if (r.code) h = `<code>${h}</code>`
      if (r.strike) h = `<s>${h}</s>`
      if (r.italic) h = `<em>${h}</em>`
      if (r.bold) h = `<strong>${h}</strong>`
      if (r.href) h = `<a href="${escapeHtml(r.href)}">${h}</a>`
      return h
    })
    .join('')
}

/** The article body as HTML (no <html> or <head>). */
export function renderBodyHtml(blocks: DocBlock[]): string {
  return blocks
    .map((b) => {
      switch (b.type) {
        case 'heading':
          return `<h${b.level}>${inlineHtml(b.inlines)}</h${b.level}>`
        case 'paragraph':
          return `<p>${inlineHtml(b.inlines)}</p>`
        case 'code':
          return `<pre><code>${escapeHtml(b.text)}</code></pre>`
        case 'list': {
          const tag = b.ordered ? 'ol' : 'ul'
          const start = b.ordered && b.start !== 1 ? ` start="${b.start}"` : ''
          const items = b.items.map((i) => `  <li>${inlineHtml(i)}</li>`).join('\n')
          return `<${tag}${start}>\n${items}\n</${tag}>`
        }
        case 'table': {
          const head = b.header.map((c) => `<th>${inlineHtml(c)}</th>`).join('')
          const rows = b.rows
            .map((r) => `    <tr>${r.map((c) => `<td>${inlineHtml(c)}</td>`).join('')}</tr>`)
            .join('\n')
          return `<table>\n  <thead><tr>${head}</tr></thead>\n  <tbody>\n${rows}\n  </tbody>\n</table>`
        }
      }
    })
    .join('\n\n')
}

const PAGE_STYLE = `
  body { max-width: 46rem; margin: 2.5rem auto; padding: 0 1.25rem; font: 17px/1.65 Georgia, 'Times New Roman', serif; color: #1c2330; }
  h1, h2, h3, h4, h5, h6 { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; line-height: 1.25; }
  h1 { font-size: 2rem; } h2 { font-size: 1.45rem; margin-top: 2rem; } h3 { font-size: 1.2rem; }
  a { color: #2457c5; }
  img { max-width: 100%; height: auto; }
  table { border-collapse: collapse; margin: 1rem 0; }
  th, td { border: 1px solid #c9d0db; padding: 0.4rem 0.7rem; text-align: left; vertical-align: top; }
  th { background: #f0f2f5; }
  pre { background: #f0f2f5; padding: 0.8rem 1rem; overflow-x: auto; }
  code { font-family: Consolas, 'SF Mono', monospace; font-size: 0.9em; }
  .byline { color: #667085; font-size: 0.9rem; }`

/** A complete, self-contained web page with the page details in its <head>. */
export function renderHtmlDocument(
  blocks: DocBlock[],
  opts: { fallbackTitle: string; meta?: Partial<PageMeta>; lang?: string }
): string {
  const meta = opts.meta ?? {}
  const title = meta.metaTitle?.trim() || documentTitle(blocks) || opts.fallbackTitle || 'Article'
  const head = [
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    `<title>${escapeHtml(title)}</title>`
  ]
  if (meta.metaDescription?.trim())
    head.push(`<meta name="description" content="${escapeHtml(meta.metaDescription.trim())}" />`)
  if (meta.author?.trim())
    head.push(`<meta name="author" content="${escapeHtml(meta.author.trim())}" />`)
  head.push(`<style>${PAGE_STYLE}\n</style>`)

  const byline = [
    meta.author?.trim() ? `By ${escapeHtml(meta.author.trim())}` : '',
    meta.datePublished?.trim()
      ? `<time datetime="${escapeHtml(meta.datePublished.trim())}">${escapeHtml(meta.datePublished.trim())}</time>`
      : ''
  ].filter(Boolean)

  // the byline goes under the title when there is one, otherwise at the top
  const body = renderBodyHtml(blocks)
  const bylineHtml = byline.length ? `<p class="byline">${byline.join(' · ')}</p>` : ''
  const withByline =
    bylineHtml && blocks[0]?.type === 'heading' && blocks[0].level === 1
      ? body.replace(/<\/h1>/, `</h1>\n${bylineHtml}`)
      : bylineHtml + (bylineHtml ? '\n\n' : '') + body

  return `<!doctype html>
<html lang="${escapeHtml(opts.lang ?? 'en')}">
<head>
${head.map((h) => '  ' + h).join('\n')}
</head>
<body>
<article>
${withByline}
</article>
</body>
</html>
`
}

function plainInline(runs: Inline[]): string {
  return runs
    .map((r) => {
      if (r.br) return '\n'
      if (r.image) return r.text ? `[Image: ${r.text}]` : ''
      if (r.href && r.href !== r.text && `mailto:${r.text}` !== r.href)
        return `${r.text} (${r.href})`
      return r.text
    })
    .join('')
}

/** The article as plain text: Markdown marks removed, links written out, lists kept readable. */
export function renderPlainText(blocks: DocBlock[]): string {
  return (
    blocks
      .map((b) => {
        switch (b.type) {
          case 'heading':
            return plainInline(b.inlines)
          case 'paragraph':
            return plainInline(b.inlines)
          case 'code':
            return b.text
          case 'list':
            return b.items
              .map((i, n) => `${b.ordered ? `${b.start + n}.` : '-'} ${plainInline(i)}`)
              .join('\n')
          case 'table':
            return [b.header, ...b.rows]
              .map((r) => r.map((c) => plainInline(c)).join('\t'))
              .join('\n')
        }
      })
      .join('\n\n') + '\n'
  )
}
