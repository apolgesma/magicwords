import type { ReactElement } from 'react'
import type { SynonymGroup } from '../../core/thesaurus/types'
import type { Target } from '../lib/text'

const POS: Record<string, string> = { n: 'noun', v: 'verb', a: 'adj', r: 'adv', '': '' }

interface Props {
  target: Target | null
  groups: SynonymGroup[]
  loading: boolean
  /** put this word in place of the selected one */
  onReplace(synonym: string): void
  /** ask the AI for words that fit this very sentence */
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

function Chips({
  words,
  onReplace
}: {
  words: string[]
  onReplace(s: string): void
}): ReactElement {
  return (
    <div className="chips">
      {words.map((s) => (
        <button
          key={s}
          className="syn-chip"
          // keep the text selected in the editor while clicking
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onReplace(s)}
          title={`Replace with “${s}”`}
        >
          {s}
        </button>
      ))}
    </div>
  )
}

/** A thesaurus for the word at the cursor: click a synonym to use it instead (Ctrl+Z undoes it). */
export function Synonyms({ target, groups, loading, onReplace, ai }: Props): ReactElement {
  return (
    <div className="synonyms">
      <div className="syn-head">
        {target ? (
          <>
            <span className="muted">Synonyms for</span> <strong>{target.word}</strong>
          </>
        ) : (
          <span className="muted">Click a word to see its synonyms</span>
        )}
      </div>

      {target && (
        <>
          <p className="muted small">Click a synonym to use it in place of the word.</p>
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
                  <Chips words={ai.synonyms} onReplace={onReplace} />
                </section>
              )}
            </div>
          )}

          <div className="syn-groups">
            {loading && groups.length === 0 && <p className="muted">Looking up…</p>}
            {!loading && groups.length === 0 && <p className="muted">No synonyms found.</p>}
            {groups.map((g) => (
              <section key={`${g.source}-${g.id}`} className="syn-group">
                <div className="syn-gloss">
                  {g.pos && <span className="tag">{POS[g.pos]}</span>}
                  {g.source === 'custom' && <span className="tag custom">yours</span>}
                  <span>{g.gloss.replace(/^Similar: /, '≈ ')}</span>
                </div>
                <Chips words={g.synonyms} onReplace={onReplace} />
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
