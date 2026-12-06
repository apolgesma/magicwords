import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from 'react'
import type { ImportReport, Page, Token } from '../../shared/api'
import { Modal } from '../components/Modal'

const PAGE = 50

export interface PairListApi {
  search(query: string, limit: number, offset: number): Promise<Page<Token>>
  save(key: string, values: string[]): Promise<void>
  remove(key: string): Promise<void>
  clear(): Promise<void>
  importFile(): Promise<ImportReport | null>
  exportFile(): Promise<string | null>
}

interface Props {
  title: string
  intro: string
  keyLabel: string
  valueLabel: string
  api: PairListApi
  /**
   * An extra panel opened from a button next to Add (My synonyms uses it for AI phrases).
   * It gets `added` to call after saving, with a message to show, and `close`.
   */
  extra?: {
    label: string
    render(added: (message: string) => void, close: () => void): ReactNode
  }
  onClose(): void
}

interface Draft {
  key: string
  values: string
  isNew: boolean
}

/** Search, edit, import and export a long list of "word -> alternatives" entries. */
export function PairListDialog({
  title,
  intro,
  keyLabel,
  valueLabel,
  api,
  extra,
  onClose
}: Props): ReactElement {
  const [extraOpen, setExtraOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<Page<Token>>({ total: 0, items: [] })
  const [draft, setDraft] = useState<Draft | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(query)
      setOffset(0)
    }, 250)
    return () => clearTimeout(t)
  }, [query])

  const load = useCallback(async () => {
    setPage(await api.search(debounced, PAGE, offset))
  }, [api, debounced, offset])
  useEffect(() => void load(), [load])

  const flash = (m: string): void => {
    setNote(m)
    setTimeout(() => setNote(''), 3500)
  }
  const fail = (e: unknown): void =>
    setError(
      (e instanceof Error ? e.message : String(e)).replace(
        /^Error invoking remote method '[^']+': (Error: )?/,
        ''
      )
    )

  const parseValues = (s: string): string[] => [
    ...new Set(
      s
        .split(/[\n|]/)
        .map((x) => x.trim())
        .filter(Boolean)
    )
  ]

  const save = async (): Promise<void> => {
    if (!draft) return
    const key = draft.key.trim()
    const values = parseValues(draft.values)
    if (!key || values.length === 0) {
      setError(`Enter a ${keyLabel.toLowerCase()} and at least one ${valueLabel.toLowerCase()}.`)
      return
    }
    setError('')
    try {
      await api.save(key, values)
      setDraft(null)
      await load()
      flash('Saved')
    } catch (e) {
      fail(e)
    }
  }

  const report = (r: ImportReport | null): void => {
    if (!r) return
    flash(
      `Imported: ${r.added} new, ${r.updated} updated${r.skipped ? `, ${r.skipped} skipped` : ''}`
    )
    void load()
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      wide
      footer={
        <>
          <button onClick={() => void api.importFile().then(report).catch(fail)}>Import…</button>
          <button
            onClick={() =>
              void api
                .exportFile()
                .then((p) => p && flash('Exported'))
                .catch(fail)
            }
          >
            Export…
          </button>
          <button
            className="danger"
            disabled={page.total === 0 && !debounced}
            onClick={() => {
              if (confirm(`Delete ALL entries? This cannot be undone.`)) {
                void api.clear().then(() => {
                  setOffset(0)
                  return load()
                })
              }
            }}
          >
            Clear all
          </button>
          <span className="flash">{note}</span>
          <button onClick={onClose}>Close</button>
        </>
      }
    >
      <p className="muted">{intro}</p>
      <div className="row">
        <input
          className="grow"
          placeholder="Search…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search"
        />
        <button onClick={() => setDraft({ key: '', values: '', isNew: true })}>Add…</button>
        {extra && (
          <button className={extraOpen ? 'on' : ''} onClick={() => setExtraOpen(!extraOpen)}>
            {extra.label}
          </button>
        )}
      </div>

      {extra &&
        extraOpen &&
        extra.render(
          (message) => {
            flash(message)
            void load()
          },
          () => setExtraOpen(false)
        )}

      {draft && (
        <div className="editor-box">
          <label>
            {keyLabel}
            <input
              value={draft.key}
              readOnly={!draft.isNew}
              onChange={(e) => setDraft({ ...draft, key: e.target.value })}
              autoFocus={draft.isNew}
            />
          </label>
          <label>
            {valueLabel} <small>(one per line)</small>
            <textarea
              rows={4}
              value={draft.values}
              onChange={(e) => setDraft({ ...draft, values: e.target.value })}
              autoFocus={!draft.isNew}
            />
          </label>
          <div className="row">
            <button className="primary" onClick={() => void save()}>
              Save
            </button>
            <button onClick={() => setDraft(null)}>Cancel</button>
            {!draft.isNew && (
              <button
                className="danger"
                onClick={() =>
                  void api.remove(draft.key).then(() => {
                    setDraft(null)
                    return load()
                  })
                }
              >
                Delete
              </button>
            )}
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}

      <div className="list" role="list">
        {page.items.length === 0 && (
          <p className="muted pad">{debounced ? 'Nothing found.' : 'Nothing here yet.'}</p>
        )}
        {page.items.map((t) => (
          <button
            key={t.phrase}
            className="list-row"
            role="listitem"
            onClick={() =>
              setDraft({ key: t.phrase, values: t.alternatives.join('\n'), isNew: false })
            }
          >
            <strong>{t.phrase}</strong>
            <span className="muted">{t.alternatives.join(' | ')}</span>
          </button>
        ))}
      </div>
      <div className="pager">
        <span className="muted">
          {page.total.toLocaleString()} {page.total === 1 ? 'entry' : 'entries'}
        </span>
        <span>
          <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
            ‹ Prev
          </button>
          <button disabled={offset + PAGE >= page.total} onClick={() => setOffset(offset + PAGE)}>
            Next ›
          </button>
        </span>
      </div>
    </Modal>
  )
}
