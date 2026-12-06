import type { FaqEntry } from './parse'

export interface ArticleParts {
  title: string
  /** the opening paragraph(s), no heading */
  intro: string
  /** each body section as Markdown, starting with its "## heading" line */
  sections: string[]
  faq: FaqEntry[]
}

/** The finished article as Markdown, in the format the SEO and AI-search checks read. */
export function assembleArticle(p: ArticleParts): string {
  const out: string[] = [`# ${p.title.replace(/^#+\s*/, '').trim()}`, p.intro.trim()]
  for (const s of p.sections) if (s.trim()) out.push(s.trim())
  if (p.faq.length > 0) {
    out.push('## FAQ')
    for (const f of p.faq) out.push(`### ${f.question}`, f.answer)
  }
  return out.filter(Boolean).join('\n\n') + '\n'
}

/**
 * Make a drafted section start with exactly the outline's heading. Models sometimes leave the
 * heading out, reword it, or add one to the intro; the outline is what the user approved.
 */
export function fixSectionHeading(draft: string, heading: string): string {
  const lines = draft.trim().split('\n')
  const first = lines.findIndex((l) => l.trim() !== '')
  const body =
    first >= 0 && /^#{1,6}\s/.test(lines[first] as string)
      ? lines.slice(first + 1)
      : lines.slice(first < 0 ? 0 : first)
  return `## ${heading}\n\n${body.join('\n').trim()}`
}

/** An intro must not start with a heading line. */
export function stripLeadingHeading(draft: string): string {
  return draft.replace(/^\s*#{1,6}\s[^\n]*\n+/, '').trim()
}
