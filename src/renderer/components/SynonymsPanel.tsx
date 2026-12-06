import { useState, type ReactElement } from 'react'
import type { SynonymGroup } from '../../core/thesaurus/types'
import type { Target } from '../lib/text'

const POS: Record<string, string> = { n: 'noun', v: 'verb', a: 'adj', r: 'adv', '': '' }

export interface SynonymActions {
  toggle(synonym: string): void
  addOwn(text: string): void
  replaceAll(): void
  useToken(): void
  saveToken(): void
  unspin(): void
}

interface Props {
  target: Target | null
  groups: SynonymGroup[]
  loading: boolean
  /** a saved token exists for the selected word */
  hasToken: boolean
  /** the selection is a spin group with at least two options */
  isGroup: boolean
  actions: SynonymActions
  /** show as a floating popup instead of the side panel */
  compact?: boolean
  /** ask Claude for words that fit this very sentence */
  ai?: AiSynonymState
}

export interface AiSynonymState {
  /** a key is set up */
  available: boolean
  loading: boolean
  synonyms: string[]
  error: string | null
  onAsk(): void
  onSettings(): void
}

export function Synonyms({
  target,
  groups,
  loading,
  hasToken,
  isGroup,
  actions,
  compact,
  ai
}: Props): ReactElement {
  const [own, setOwn] = useState('')
  const has = (s: string): boolean =>
    !!target?.options?.some((o) => o.toLowerCase() === s.toLowerCase())

  const submit = (): void => {
    if (!own.trim()) return
    actions.addOwn(own)
    setOwn('')
  }

  return (
    <div className={`synonyms${compact ? ' compact' : ''}`}>
      <div className="syn-head">
        {target ? (
          <>
            <span className="muted">Synonyms for</span> <strong>{target.word}</strong>
          </>
        ) : (
          <span className="muted">Select a word to see synonyms</span>
        )}
      </div>

      {target && (
        <>
          <div className="syn-actions">
            <button
              onClick={actions.replaceAll}
              disabled={!isGroup}
              title="Apply this spin to every other occurrence of the word"
            >
              Replace all
            </button>
            <button
              onClick={actions.useToken}
              disabled={!hasToken}
              title="Spin the word with its saved token"
            >
              Use token
            </button>
            <button
              onClick={actions.saveToken}
              disabled={!isGroup}
              title="Save this spin as a token for reuse"
            >
              Save token
            </button>
            <button
              onClick={actions.unspin}
              disabled={!isGroup}
              title="Remove this spin and keep the original word"
            >
              Unspin
            </button>
          </div>

          <div className="own">
            <input
              value={own}
              placeholder="Type your own alternative…"
              onChange={(e) => setOwn(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter') submit()
              }}
              aria-label="Your own alternative"
            />
            <button
              onClick={submit}
              disabled={!own.trim()}
              title="Add it to the spin and to your custom synonyms"
            >
              Insert
            </button>
          </div>

          {ai && (
            <div className="ai-syn">
              <button
                onClick={ai.available ? ai.onAsk : ai.onSettings}
                disabled={ai.loading}
                title="Ask the AI for words that fit this sentence"
              >
                {ai.loading
                  ? 'Asking the AI…'
                  : ai.available
                    ? '✨ Fit this sentence'
                    : '✨ Set up AI for this'}
              </button>
              {ai.error && <div className="error small">{ai.error}</div>}
              {ai.synonyms.length > 0 && (
                <section className="syn-group">
                  <div className="syn-gloss">
                    <span className="tag custom">AI</span>
                    <span>fit this sentence</span>
                  </div>
                  <div className="chips">
                    {ai.synonyms.map((s) => (
                      <button
                        key={s}
                        className={`syn-chip${has(s) ? ' on' : ''}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => actions.toggle(s)}
                        aria-pressed={has(s)}
                      >
                        {has(s) && <span aria-hidden>✓ </span>}
                        {s}
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          <div className="syn-groups">
            {loading && groups.length === 0 && <p className="muted">Looking up…</p>}
            {!loading && groups.length === 0 && (
              <p className="muted">No synonyms found. Type your own above.</p>
            )}
            {groups.map((g) => (
              <section key={`${g.source}-${g.id}`} className="syn-group">
                <div className="syn-gloss">
                  {g.pos && <span className="tag">{POS[g.pos]}</span>}
                  {g.source === 'custom' && <span className="tag custom">yours</span>}
                  <span>{g.gloss.replace(/^Similar: /, '≈ ')}</span>
                </div>
                <div className="chips">
                  {g.synonyms.map((s) => (
                    <button
                      key={s}
                      className={`syn-chip${has(s) ? ' on' : ''}`}
                      // keep the text selected in the editor while clicking
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => actions.toggle(s)}
                      aria-pressed={has(s)}
                    >
                      {has(s) && <span aria-hidden>✓ </span>}
                      {s}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
