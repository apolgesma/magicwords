import { useEffect, useRef, useState, type ReactElement } from 'react'
import { estimateTokens } from '../../core/ai/estimate'
import type { SavedPrompts } from '../../shared/api'

interface Props {
  value: string
  onChange(text: string): void
  /** a line under the box saying where the instructions are used */
  hint: string
  placeholder?: string
  disabled?: boolean
  /** fill in the default saved prompt when the box opens empty */
  useDefault?: boolean
  /** called once the saved prompts have been loaded (and the default filled in, if it was) */
  onLoaded?(): void
}

const NONE: SavedPrompts = { prompts: [], defaultName: null }

/**
 * The "Custom instructions" box with the writer's saved prompts: pick one to fill the box,
 * save the box under a name, delete one, or make one the default.
 */
export function InstructionsField({
  value,
  onChange,
  hint,
  placeholder,
  disabled,
  useDefault = true,
  onLoaded
}: Props): ReactElement {
  const [saved, setSaved] = useState<SavedPrompts>(NONE)
  const [chosen, setChosen] = useState('')
  const [naming, setNaming] = useState<string | null>(null)
  const [error, setError] = useState('')
  // the box may be typed in before the saved prompts arrive: only fill an untouched box
  const touched = useRef(value !== '')

  useEffect(() => {
    let live = true
    window.mw
      .savedPrompts()
      .then((s) => {
        if (!live) return
        setSaved(s)
        const d = s.prompts.find((p) => p.name === s.defaultName)
        if (useDefault && d && !touched.current) {
          onChange(d.text)
          setChosen(d.name)
        }
        onLoaded?.()
      })
      .catch(() => {
        // without saved prompts the box still works
      })
    return () => {
      live = false
    }
    // load once, when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const act = async (f: () => Promise<SavedPrompts>): Promise<boolean> => {
    setError('')
    try {
      setSaved(await f())
      return true
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
          : String(e)
      )
      return false
    }
  }

  const pick = (name: string): void => {
    const p = saved.prompts.find((x) => x.name === name)
    if (!p) return setChosen('')
    if (
      value.trim() &&
      value.trim() !== p.text &&
      !confirm(`Replace the text in the box with "${p.name}"?`)
    )
      return
    touched.current = true
    setChosen(p.name)
    onChange(p.text)
  }

  const save = async (): Promise<void> => {
    const name = (naming ?? '').trim()
    const exists = saved.prompts.some((p) => p.name.toLowerCase() === name.toLowerCase())
    if (exists && !confirm(`Replace the saved prompt "${name}"?`)) return
    if (await act(() => window.mw.savePrompt(name, value))) {
      // the main process keeps the name with its spaces tidied, in the case typed now
      setChosen(name.replace(/\s+/g, ' '))
      setNaming(null)
    }
  }

  const remove = async (): Promise<void> => {
    if (!chosen || !confirm(`Delete the saved prompt "${chosen}"? The text in the box stays.`))
      return
    if (await act(() => window.mw.deletePrompt(chosen))) setChosen('')
  }

  const isDefault = chosen !== '' && saved.defaultName === chosen
  const current = saved.prompts.find((p) => p.name === chosen)
  const edited = current !== undefined && current.text !== value.trim()

  return (
    <div className="field instructions-field">
      <span className="field-head">
        <span>
          Custom instructions <small>(optional)</small>
        </span>
        <span className="row saved-prompts">
          <select
            aria-label="Saved prompts"
            value={current ? chosen : ''}
            onChange={(e) => pick(e.target.value)}
            disabled={disabled}
          >
            <option value="">
              {saved.prompts.length ? 'Saved prompts…' : 'No saved prompts yet'}
            </option>
            {saved.prompts.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
                {p.name === saved.defaultName ? ' (default)' : ''}
              </option>
            ))}
          </select>
          <button
            onClick={() => setNaming(current?.name ?? '')}
            disabled={disabled || !value.trim() || naming !== null}
          >
            Save as…
          </button>
          {current && (
            <>
              <label
                className="check-row"
                title="Fill this prompt in whenever a new article, rewrite or bulk run starts"
              >
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={() =>
                    void act(() => window.mw.setDefaultPrompt(isDefault ? null : chosen))
                  }
                  disabled={disabled}
                />
                Default
              </label>
              <button onClick={() => void remove()} disabled={disabled}>
                Delete
              </button>
            </>
          )}
        </span>
      </span>
      {naming !== null && (
        <span className="row">
          <input
            aria-label="Name for the saved prompt"
            value={naming}
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter' && naming.trim()) void save()
              if (e.key === 'Escape') setNaming(null)
            }}
            placeholder="Name, for example: British blog style"
            maxLength={80}
            autoFocus
          />
          <button className="primary" onClick={() => void save()} disabled={!naming.trim()}>
            Save
          </button>
          <button onClick={() => setNaming(null)}>Cancel</button>
        </span>
      )}
      <textarea
        className="instructions"
        aria-label="Custom instructions"
        value={value}
        onChange={(e) => {
          touched.current = true
          onChange(e.target.value)
        }}
        onKeyDown={(e) => e.stopPropagation()}
        rows={value.length > 600 ? 12 : 4}
        placeholder={placeholder}
        disabled={disabled}
      />
      <small>
        {error ? <span className="warn-text">{error} </span> : null}
        {edited ? `Changed from "${current.name}": use Save as… to keep the change. ` : ''}
        {hint}{' '}
        {value.length > 2000 &&
          `${value.length.toLocaleString()} characters, about ${estimateTokens(value).toLocaleString()} tokens added to each request.`}
      </small>
    </div>
  )
}
