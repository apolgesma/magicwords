import { useState, type ReactElement } from 'react'
import type { CheckItem, CheckReport, CheckStatus, TextRange } from '../../core/seo/types'

const ICON: Record<CheckStatus, string> = { pass: '✓', warn: '!', fail: '✕', info: 'i' }

export function ScoreRing({ score, label }: { score: number; label: string }): ReactElement {
  const level = score >= 80 ? 'good' : score >= 55 ? 'ok' : 'bad'
  return (
    <div className="score-wrap">
      <div
        className={`score ${level}`}
        style={{ ['--pct' as string]: `${score}%` }}
        role="img"
        aria-label={`${label}: ${score} out of 100`}
      >
        <span>{score}</span>
      </div>
      <div className="score-text">
        <strong>{label}</strong>
        <span className="muted">out of 100</span>
      </div>
    </div>
  )
}

interface Props {
  report: CheckReport
  /** can the editor jump to a range? (not when checking a sample version) */
  canJump: boolean
  onJump(range: TextRange): void
}

function Item({
  item,
  canJump,
  onJump
}: {
  item: CheckItem
  canJump: boolean
  onJump(r: TextRange): void
}): ReactElement {
  const [n, setN] = useState(0)
  const at = item.at ?? []
  return (
    <li className={`check ${item.status}`}>
      <span className="check-icon" aria-hidden>
        {ICON[item.status]}
      </span>
      <div className="check-body">
        <div className="check-label">
          {item.label}
          {at.length > 0 && item.status !== 'pass' && (
            <button
              className="link"
              disabled={!canJump}
              title={
                canJump ? 'Show it in the editor' : 'Switch to “original wording” to jump to it'
              }
              onClick={() => {
                onJump(at[n % at.length] as TextRange)
                setN(n + 1)
              }}
            >
              show{at.length > 1 ? ` (${(n % at.length) + 1}/${at.length})` : ''}
            </button>
          )}
        </div>
        <div className="check-detail">{item.detail}</div>
        {item.fix && item.status !== 'pass' && <div className="check-fix">→ {item.fix}</div>}
      </div>
    </li>
  )
}

export function CheckList({ report, canJump, onJump }: Props): ReactElement {
  const attention = report.items.filter((i) => i.status === 'fail' || i.status === 'warn')
  attention.sort((a, b) => (a.status === b.status ? 0 : a.status === 'fail' ? -1 : 1))
  const passed = report.items.filter((i) => i.status === 'pass')
  const info = report.items.filter((i) => i.status === 'info')
  return (
    <div className="checklist">
      {attention.length > 0 && (
        <>
          <h4>
            Needs attention <span className="count">{attention.length}</span>
          </h4>
          <ul>
            {attention.map((i) => (
              <Item key={i.id} item={i} canJump={canJump} onJump={onJump} />
            ))}
          </ul>
        </>
      )}
      {attention.length === 0 && <p className="all-good">Nothing needs attention. 🎉</p>}
      {info.length > 0 && (
        <>
          <h4>Notes</h4>
          <ul>
            {info.map((i) => (
              <Item key={i.id} item={i} canJump={canJump} onJump={onJump} />
            ))}
          </ul>
        </>
      )}
      {passed.length > 0 && (
        <details>
          <summary>
            Passed <span className="count">{passed.length}</span>
          </summary>
          <ul>
            {passed.map((i) => (
              <Item key={i.id} item={i} canJump={canJump} onJump={onJump} />
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
