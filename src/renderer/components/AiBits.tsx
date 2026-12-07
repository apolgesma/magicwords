import { Fragment, type ReactElement, type ReactNode } from 'react'
import type { CostRange } from '../../core/ai/estimate'
import { formatUsd } from '../../core/ai/models'
import {
  formattedDiff,
  type FormattedDiff,
  type MarkedBlock,
  type MarkedInline
} from '../../core/text/formattedDiff'
import type { PageError } from '../../shared/aiError'

/** Errors where changing a setting (the key, the limit) is the fix. */
const SETTINGS_CODES = new Set(['no-key', 'auth', 'billing', 'spend-limit', 'key'])

export function AiErrorNote({
  error,
  onSettings
}: {
  error: PageError | null
  onSettings?: () => void
}): ReactElement | null {
  if (!error) return null
  return (
    <div className="ai-error" role="alert">
      <span>{error.message}</span>
      {onSettings && SETTINGS_CODES.has(error.code) && (
        <button onClick={onSettings}>Open AI settings</button>
      )}
    </div>
  )
}

/** "About $0.04 (at most $0.11)" */
export function EstimateLine({
  range,
  label = 'Estimated cost'
}: {
  range: CostRange
  label?: string
}): ReactElement {
  return (
    <p
      className="estimate"
      title="A guess made before anything is sent. The real cost is shown afterwards."
    >
      {label}: about <strong>{formatUsd(range.expected)}</strong>{' '}
      <span className="muted">(up to {formatUsd(range.high)})</span>
    </p>
  )
}

export function CostLine({ usd }: { usd: number | undefined }): ReactElement | null {
  if (usd === undefined) return null
  return <p className="muted small">This cost {formatUsd(usd)}.</p>
}

const diffCache = new Map<string, FormattedDiff>()
/** The comparison of two texts, worked out once (a dialog shows it and its % changed). */
export function compareTexts(before: string, after: string): FormattedDiff {
  const key = `${before}\u0002${after}`
  let d = diffCache.get(key)
  if (!d) {
    d = formattedDiff(before, after)
    if (diffCache.size >= 40) diffCache.delete(diffCache.keys().next().value as string)
    diffCache.set(key, d)
  }
  return d
}

type Change = 'del' | 'ins' | null

function Runs({ runs, change }: { runs: MarkedInline[]; change: Change }): ReactElement {
  return (
    <>
      {runs.map((r, i) => {
        let el: ReactNode
        if (r.br) el = <br />
        else if (r.image)
          el = (
            <span className="diff-pic" title={r.image.src}>
              🖼 {r.text || 'Picture'}
            </span>
          )
        else {
          el = r.text
          if (r.code) el = <code>{el}</code>
          if (r.strike) el = <s>{el}</s>
          if (r.italic) el = <em>{el}</em>
          if (r.bold) el = <strong>{el}</strong>
          if (r.href)
            el = (
              <span className="diff-link" title={r.href}>
                {el}
              </span>
            )
        }
        if (r.changed && change === 'del') el = <del>{el}</del>
        if (r.changed && change === 'ins') el = <ins>{el}</ins>
        return <Fragment key={i}>{el}</Fragment>
      })}
    </>
  )
}

/** Article text drawn as it reads (headings, lists, tables), with changed parts marked. */
export function FormattedText({
  blocks,
  change = null
}: {
  blocks: MarkedBlock[]
  change?: Change
}): ReactElement {
  return (
    <>
      {blocks.map((b, i) => {
        const cls = b.changed && change ? `changed-${change}` : undefined
        switch (b.type) {
          case 'heading': {
            const H = `h${Math.min(6, b.level)}` as 'h1'
            return (
              <H key={i} className={cls}>
                <Runs runs={b.inlines} change={change} />
              </H>
            )
          }
          case 'paragraph':
            return (
              <p key={i} className={cls}>
                <Runs runs={b.inlines} change={change} />
              </p>
            )
          case 'code':
            return (
              <pre key={i} className={cls}>
                <Runs runs={b.inlines.map((r) => ({ ...r, code: false }))} change={change} />
              </pre>
            )
          case 'list': {
            const L = b.ordered ? 'ol' : 'ul'
            return (
              <L key={i} className={cls} start={b.ordered ? b.start : undefined}>
                {b.items.map((item, k) => (
                  <li key={k}>
                    <Runs runs={item} change={change} />
                  </li>
                ))}
              </L>
            )
          }
          case 'table':
            return (
              <table key={i} className={cls}>
                <thead>
                  <tr>
                    {b.header.map((c, k) => (
                      <th key={k}>
                        <Runs runs={c} change={change} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((row, r) => (
                    <tr key={r}>
                      {row.map((c, k) => (
                        <td key={k}>
                          <Runs runs={c} change={change} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )
        }
      })}
    </>
  )
}

/** Before and after, drawn as they read, with the changed words marked. */
export function DiffView({ before, after }: { before: string; after: string }): ReactElement {
  const d = compareTexts(before, after)
  return (
    <div className="diff-pair">
      <div>
        <h4>Before</h4>
        <div className="diff-box doc-diff" aria-label="Before">
          <FormattedText blocks={d.before} change="del" />
        </div>
      </div>
      <div>
        <h4>After</h4>
        <div className="diff-box doc-diff" aria-label="After">
          <FormattedText blocks={d.after} change="ins" />
        </div>
      </div>
    </div>
  )
}
