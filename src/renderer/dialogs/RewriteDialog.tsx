import { useMemo, useState, type ReactElement, type ReactNode } from 'react'
import {
  analyze,
  containsPhrase,
  countWords,
  generateMany,
  parse,
  stripSpins
} from '../../core/spintax'
import { similarSentences, uniqueness } from '../../core/seo/uniqueness'
import { Modal } from '../components/Modal'
import { formatCount } from '../lib/text'

interface Props {
  text: string
  title: string
  protectedWords: string[]
  onUse(text: string): void
  onClose(): void
}

/** The text with the given ranges wrapped in <mark>. */
function highlight(text: string, ranges: Array<{ from: number; to: number }>): ReactNode {
  if (ranges.length === 0) return text
  const out: ReactNode[] = []
  let at = 0
  ranges.forEach((r, i) => {
    if (r.from > at) out.push(text.slice(at, r.from))
    out.push(
      <mark key={i} className="copied" title="Repeats the original">
        {text.slice(r.from, r.to)}
      </mark>
    )
    at = r.to
  })
  if (at < text.length) out.push(text.slice(at))
  return out
}

export function RewriteDialog({
  text,
  title,
  protectedWords,
  onUse,
  onClose
}: Props): ReactElement {
  const [seed, setSeed] = useState(() => Math.random())
  const [note, setNote] = useState('')
  const stats = useMemo(() => analyze(text), [text])

  // protected words that really occur in the article must survive every rewrite
  const required = useMemo(() => {
    const original = stripSpins(text, 'first')
    return protectedWords.filter((p) => containsPhrase(original, p))
  }, [text, protectedWords])

  const version = useMemo(() => {
    const r = generateMany(parse(text).nodes, 1, {
      seed,
      unique: false,
      required,
      maxAttempts: 500
    })
    return r.versions[0] ?? null
  }, [text, seed, required])

  const original = useMemo(() => stripSpins(text, 'first'), [text])
  const fresh = useMemo(() => (version ? uniqueness(version, original) : null), [version, original])
  const copied = useMemo(
    () => (version ? similarSentences(version, original) : []),
    [version, original]
  )

  const flash = (m: string): void => {
    setNote(m)
    setTimeout(() => setNote(''), 2500)
  }

  return (
    <Modal
      title="Rewrite"
      onClose={onClose}
      wide
      footer={
        <>
          <button className="primary" onClick={() => setSeed(Math.random())}>
            Another version
          </button>
          <button
            disabled={!version}
            onClick={() => {
              void navigator.clipboard.writeText(version ?? '').then(() => flash('Copied'))
            }}
          >
            Copy
          </button>
          <button
            disabled={!version}
            onClick={() =>
              void window.mw
                .saveTextDialog(`${title}-rewritten.txt`, version ?? '')
                .then((p) => p && flash('Saved'))
            }
          >
            Save…
          </button>
          <button
            disabled={!version}
            onClick={() => version && onUse(version)}
            title="Replace the editor text with this version (undoable)"
          >
            Use as article
          </button>
          <span className="flash">{note}</span>
          <button onClick={onClose}>Close</button>
        </>
      }
    >
      <p className="muted">
        One of {formatCount(stats.variants)} possible versions · {stats.rewrittenPercent}% of the
        words are spun
        {required.length > 0 && ` · keeps protected words (${required.join(', ')})`}
      </p>
      {version ? (
        <>
          <pre className="preview">{highlight(version, copied)}</pre>
          <p className="muted">
            {countWords(version).toLocaleString()} words ·{' '}
            <span className={fresh !== null && fresh < 30 ? 'warn-text' : ''}>
              {fresh}% of the wording is new compared with the original
            </span>
            {copied.length > 0 &&
              ` · ${copied.length} sentence${copied.length === 1 ? ' is' : 's are'} copied from the original (highlighted)`}
          </p>
        </>
      ) : (
        <p className="error">
          No version could be made that keeps your protected words. Check the spins around them.
        </p>
      )}
    </Modal>
  )
}
