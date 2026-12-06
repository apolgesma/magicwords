import type { ReactElement } from 'react'
import { ARTICLE_FORMATS, FORMATS, isArticleFormat, type ArticleFormat } from '../../core/formats'

interface Props {
  value: ArticleFormat | ''
  onChange(v: ArticleFormat | ''): void
  /** text of the "no format" option */
  none?: string
  'aria-label'?: string
}

/** A drop-down of the article formats, with a "none" choice first. */
export function FormatSelect({
  value,
  onChange,
  none = 'General article',
  ...rest
}: Props): ReactElement {
  return (
    <select
      value={value}
      onChange={(e) => onChange(isArticleFormat(e.target.value) ? e.target.value : '')}
      aria-label={rest['aria-label']}
    >
      <option value="">{none}</option>
      {ARTICLE_FORMATS.map((f) => (
        <option key={f} value={f}>
          {FORMATS[f].name}
        </option>
      ))}
    </select>
  )
}
