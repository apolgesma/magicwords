import { useState, type ReactElement } from 'react'
import type { KeywordStat, KeywordSurvival } from '../../core/seo/keywords'
import type { KeywordInput } from '../../core/seo/types'

export type CheckMode = 'original' | 'sample'

interface Props {
  keywords: KeywordInput
  stats: KeywordStat[]
  survival: KeywordSurvival[]
  hasSpins: boolean
  words: number
  mode: CheckMode
  highlight: boolean
  onMode(m: CheckMode): void
  onReroll(): void
  onHighlight(on: boolean): void
  onSetMain(keyword: string): void
  onAddSecondary(keyword: string): void
  onRemoveSecondary(keyword: string): void
}

const STATUS_LABEL = { missing: 'Not used', low: 'Too few', ok: 'Good', high: 'Too many' } as const
const tick = (ok: boolean | null): string => (ok === null ? '–' : ok ? '✓' : '✕')

export function ModeSwitch({
  mode,
  onMode,
  onReroll
}: {
  mode: CheckMode
  onMode(m: CheckMode): void
  onReroll(): void
}): ReactElement {
  return (
    <div className="mode-switch">
      <label>
        Check the
        <select
          value={mode}
          onChange={(e) => onMode(e.target.value as CheckMode)}
          aria-label="What to check"
        >
          <option value="original">original wording</option>
          <option value="sample">a sample version</option>
        </select>
      </label>
      {mode === 'sample' && (
        <button onClick={onReroll} title="Pick a different random version">
          New sample
        </button>
      )}
    </div>
  )
}

export function KeywordsPanel(p: Props): ReactElement {
  const [main, setMain] = useState(p.keywords.main)
  const [mainFor, setMainFor] = useState(p.keywords.main)
  const [secondary, setSecondary] = useState('')
  // follow changes that come from outside (switching project)
  if (mainFor !== p.keywords.main) {
    setMainFor(p.keywords.main)
    setMain(p.keywords.main)
  }
  const survivalOf = (k: string): number | undefined =>
    p.survival.find((s) => s.keyword === k)?.percent

  const addSecondary = (): void => {
    const k = secondary.trim()
    if (!k) return
    p.onAddSecondary(k)
    setSecondary('')
  }

  return (
    <div className="keywords-panel">
      <ModeSwitch mode={p.mode} onMode={p.onMode} onReroll={p.onReroll} />

      <label className="field">
        Main keyword
        <div className="row">
          <input
            className="grow"
            value={main}
            placeholder="The phrase this article should rank for"
            onChange={(e) => setMain(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') p.onSetMain(main.trim())
            }}
            onBlur={() => main.trim() !== p.keywords.main && p.onSetMain(main.trim())}
            aria-label="Main keyword"
          />
          {p.keywords.main && (
            <button
              className="icon"
              title="Clear the main keyword"
              onClick={() => {
                setMain('')
                p.onSetMain('')
              }}
            >
              ✕
            </button>
          )}
        </div>
      </label>

      <label className="field">
        Secondary keywords
        <div className="row">
          <input
            className="grow"
            value={secondary}
            placeholder="Related phrases, one at a time"
            onChange={(e) => setSecondary(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') addSecondary()
            }}
            aria-label="Add a secondary keyword"
          />
          <button onClick={addSecondary} disabled={!secondary.trim()}>
            Add
          </button>
        </div>
      </label>
      {p.keywords.secondary.length > 0 && (
        <div className="chips">
          {p.keywords.secondary.map((k) => (
            <span key={k} className="kw-chip">
              {k}
              <button
                className="x"
                aria-label={`Remove ${k}`}
                onClick={() => p.onRemoveSecondary(k)}
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      )}

      <label className="check-row">
        <input
          type="checkbox"
          checked={p.highlight}
          onChange={(e) => p.onHighlight(e.target.checked)}
        />
        Highlight keywords in the editor
      </label>

      {p.stats.length === 0 && (
        <p className="muted">
          Set a main keyword to see how often it is used, where, and whether that looks natural to a
          search engine.
        </p>
      )}

      {p.stats.map((k) => {
        const kept = survivalOf(k.keyword)
        return (
          <section key={k.keyword} className={`kw-card ${k.status}`}>
            <div className="kw-head">
              <strong>{k.keyword}</strong>
              <span className="tag">{k.role === 'main' ? 'main' : 'secondary'}</span>
              <span className={`pill ${k.status}`}>{STATUS_LABEL[k.status]}</span>
            </div>
            <div className="kw-nums">
              <span>
                <b>{k.count}</b> use{k.count === 1 ? '' : 's'}
              </span>
              <span>
                <b>{k.density}%</b> of {p.words.toLocaleString()} words
              </span>
            </div>
            <div className="muted small">{k.message}</div>
            <ul className="placement">
              <li className={k.placement.title ? 'yes' : 'no'}>{tick(k.placement.title)} Title</li>
              <li className={k.placement.first100Words ? 'yes' : 'no'}>
                {tick(k.placement.first100Words)} First 100 words
              </li>
              <li className={k.placement.headings > 0 ? 'yes' : 'no'}>
                {tick(k.placement.headings > 0)} Headings
                {k.placement.headings > 0 ? ` (${k.placement.headings})` : ''}
              </li>
              <li className={k.placement.lastParagraph ? 'yes' : 'no'}>
                {tick(k.placement.lastParagraph)} Last paragraph
              </li>
              {k.placement.metaTitle !== null && (
                <li className={k.placement.metaTitle ? 'yes' : 'no'}>
                  {tick(k.placement.metaTitle)} Title tag
                </li>
              )}
              {k.placement.metaDescription !== null && (
                <li className={k.placement.metaDescription ? 'yes' : 'no'}>
                  {tick(k.placement.metaDescription)} Meta description
                </li>
              )}
            </ul>
            {p.hasSpins && kept !== undefined && (
              <div
                className={`survival ${kept < 100 ? 'warn' : ''}`}
                title="Share of 300 random versions that still contain this keyword"
              >
                Kept in {kept}% of versions
                {kept < 100 && ' — protect it or keep it out of spins'}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
