import type { ReactElement } from 'react'
import { LIMITS } from '../../core/seo/seoCheck'
import type { PageMeta } from '../../core/seo/types'
import { FormatSelect } from './FormatSelect'

interface Props {
  meta: PageMeta
  /** the article's H1, used when no title tag is given */
  fallbackTitle: string
  onChange(patch: Partial<PageMeta>): void
}

function counter(n: number, min: number, max: number): string {
  if (n === 0) return 'empty'
  return n >= min && n <= max ? 'good' : 'off'
}

const clip = (s: string, n: number): string =>
  s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s

/** Title tag, meta description, author and dates, with a preview of the search result. */
export function PageDetails({ meta, fallbackTitle, onChange }: Props): ReactElement {
  const title = meta.metaTitle.trim() || fallbackTitle
  const tl = LIMITS.title
  const dl = LIMITS.description
  return (
    <details className="page-details">
      <summary>
        Page details <span className="muted">· title tag, description, author, format, dates</span>
      </summary>

      <div className="serp" aria-label="Search result preview">
        <div className="serp-url">example.com › your-page</div>
        <div className="serp-title">{clip(title || 'Your title appears here', tl.max + 5)}</div>
        <div className="serp-desc">
          {clip(meta.metaDescription.trim() || 'Your meta description appears here.', dl.max)}
        </div>
      </div>

      <label className="field">
        <span className="field-head">
          Title tag
          <span className={`counter ${counter(title.length, tl.min, tl.max)}`}>
            {title.length}/{tl.max}
          </span>
        </span>
        <input
          value={meta.metaTitle}
          placeholder={fallbackTitle ? `Uses your H1: ${fallbackTitle}` : 'Defaults to the H1'}
          onChange={(e) => onChange({ metaTitle: e.target.value })}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </label>

      <label className="field">
        <span className="field-head">
          Meta description
          <span
            className={`counter ${counter(meta.metaDescription.trim().length, dl.min, dl.max)}`}
          >
            {meta.metaDescription.trim().length}/{dl.max}
          </span>
        </span>
        <textarea
          rows={3}
          value={meta.metaDescription}
          placeholder={`${dl.min}-${dl.max} characters that make people want to click`}
          onChange={(e) => onChange({ metaDescription: e.target.value })}
          onKeyDown={(e) => e.stopPropagation()}
        />
      </label>

      <div className="form two">
        <label className="field">
          Author
          <input
            value={meta.author}
            onChange={(e) => onChange({ author: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
          />
        </label>
        <label className="field">
          Format
          <FormatSelect
            value={meta.format ?? ''}
            onChange={(format) => onChange({ format })}
            none="None"
            aria-label="Article format"
          />
        </label>
        <label className="field">
          Published
          <input
            type="date"
            value={meta.datePublished}
            onChange={(e) => onChange({ datePublished: e.target.value })}
          />
        </label>
        <label className="field">
          Updated
          <input
            type="date"
            value={meta.dateModified}
            onChange={(e) => onChange({ dateModified: e.target.value })}
          />
        </label>
      </div>
    </details>
  )
}
