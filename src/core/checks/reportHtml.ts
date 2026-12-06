import { DETECTOR_WARNING, GENERAL_TIPS } from './tips'
import type { QualityPart, QualityReport } from './quality'
import { PROVIDER_NAMES, type DetectionResult, type PlagiarismResult } from './types'

/** A report that can be saved as a web page or printed to PDF: one file, no scripts. */
export interface ReportContext {
  title: string
  /** ISO time the report was made */
  generatedAt: string
  words: number
  plagiarism: PlagiarismResult | null
  detection: DetectionResult | null
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

const safeUrl = (u: string): string => (/^https?:\/\//i.test(u) ? esc(u) : '')

const STATUS_COLOR = {
  good: '#1a7f4b',
  ok: '#9a6700',
  weak: '#b3261e',
  missing: '#6b7280'
} as const

function partRow(p: QualityPart): string {
  const score = p.score === null ? '—' : String(p.score)
  const tags = [
    p.guideOnly ? '<span class="tag">guide only</span>' : '',
    p.stale ? '<span class="tag warn">older text</span>' : ''
  ].join('')
  return `<tr>
  <td><strong>${esc(p.label)}</strong> ${tags}</td>
  <td class="num" style="color:${STATUS_COLOR[p.status]}">${score}</td>
  <td class="num muted">${p.weight}%</td>
  <td>${esc(p.detail)}</td>
</tr>`
}

function plagiarismSection(r: PlagiarismResult): string {
  const rows = r.matches
    .slice(0, 25)
    .map((m) => {
      const url = safeUrl(m.url)
      return `<li>${url ? `<a href="${url}" rel="noopener noreferrer">${esc(m.title || m.url)}</a>` : esc(m.title || m.url)}
      <span class="muted"> — ${esc(m.url)}${m.percent !== null ? `, ${m.percent}% of the article` : m.words !== null ? `, about ${m.words} words` : ''}</span>
      ${m.snippet ? `<blockquote>${esc(m.snippet)}</blockquote>` : ''}</li>`
    })
    .join('\n')
  return `<h2>Web plagiarism (${esc(PROVIDER_NAMES[r.provider])})</h2>
<p>${r.percentMatched}%${r.approximate ? ' (at least)' : ''} of ${r.checkedWords.toLocaleString('en-US')} checked words was found on ${r.matches.length} other page${r.matches.length === 1 ? '' : 's'}.${r.testMode ? ' <strong>Test mode: this describes a sample page, not the article.</strong>' : ''}</p>
${rows ? `<ol>${rows}</ol>` : '<p class="muted">No matching pages were found.</p>'}`
}

function detectionSection(r: DetectionResult): string {
  const flagged = r.sentences.filter((s) => s.flagged)
  return `<h2>AI detection (${esc(PROVIDER_NAMES[r.provider])})</h2>
<p class="notice">${esc(DETECTOR_WARNING)}</p>
<p>${esc(r.headline)}${r.confidence ? `. Confidence: ${esc(r.confidence)}` : ''}. ${r.flaggedPercent}% of sentences are flagged.</p>
${
  flagged.length
    ? `<ul>${flagged
        .slice(0, 40)
        .map(
          (s) =>
            `<li>${esc(s.text)} <span class="muted">(${Math.round(s.aiScore * 100)}%)</span></li>`
        )
        .join('\n')}</ul>
<p>What helps any article, whoever wrote it:</p><ul>${GENERAL_TIPS.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`
    : '<p class="muted">No sentences were flagged.</p>'
}`
}

export function qualityToHtml(report: QualityReport, ctx: ReportContext): string {
  const when = new Date(ctx.generatedAt)
  const date = Number.isNaN(when.getTime())
    ? ctx.generatedAt
    : when.toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
  const overall = report.overall === null ? '—' : String(report.overall)
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Quality report: ${esc(ctx.title)}</title>
<style>
  body{font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1f2328;max-width:820px;margin:32px auto;padding:0 20px}
  h1{font-size:22px;margin:0 0 4px} h2{font-size:17px;margin:28px 0 8px;border-bottom:1px solid #d0d7de;padding-bottom:4px}
  .muted{color:#6b7280}.num{text-align:right;white-space:nowrap}
  .score{display:flex;align-items:baseline;gap:12px;margin:16px 0}.score b{font-size:44px}
  table{border-collapse:collapse;width:100%}td,th{padding:7px 8px;border-bottom:1px solid #eaeef2;vertical-align:top;text-align:left}
  th.num{text-align:right}.tag{font-size:11px;border:1px solid #d0d7de;border-radius:10px;padding:0 6px;color:#57606a}.tag.warn{color:#9a6700;border-color:#9a6700}
  blockquote{margin:4px 0 8px;padding-left:10px;border-left:3px solid #d0d7de;color:#57606a}
  .notice{background:#fff8c5;border:1px solid #d4a72c;border-radius:6px;padding:8px 10px}
  footer{margin-top:32px;font-size:12px;color:#6b7280}
  @media print{body{margin:0}}
</style></head><body>
<h1>Quality report</h1>
<div class="muted">${esc(ctx.title)} · ${ctx.words.toLocaleString('en-US')} words · ${esc(date)}</div>
<div class="score"><b>${overall}</b><span>/ 100 · ${esc(report.grade)}</span></div>
<p class="muted">Based on ${report.checked} of ${report.total} checks. A check that was not run is left out of the score instead of counting against it.</p>
<table><thead><tr><th>Check</th><th class="num">Score</th><th class="num">Weight</th><th>Result</th></tr></thead>
<tbody>${report.parts.map(partRow).join('\n')}</tbody></table>
${ctx.plagiarism ? plagiarismSection(ctx.plagiarism) : ''}
${ctx.detection ? detectionSection(ctx.detection) : ''}
<footer>Made with MagicWords. The scores are guides based on common good practice, not rules set by any search engine.</footer>
</body></html>`
}
