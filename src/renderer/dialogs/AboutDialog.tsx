import { useEffect, useMemo, useState, type ReactElement } from 'react'
import type { AppInfo, Notice } from '../../shared/api'
import { Logo } from '../components/Logo'
import { Modal } from '../components/Modal'

interface Props {
  tab: 'about' | 'licences'
  onTab(tab: 'about' | 'licences'): void
  onClose(): void
}

const PLATFORM: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }

/** "WordNet 3.1 · 67,088 meaning groups", plus Moby when it was built in. */
function thesaurusText(t: Record<string, string>): string {
  const groups = (k: string): string => Number(t[k] ?? 0).toLocaleString()
  const parts = [
    t.wordnet ? `WordNet ${t.wordnet} (${groups('wordnet_groups')} meaning groups)` : ''
  ]
  if (Number(t.moby_groups ?? 0) > 0)
    parts.push(`Moby Thesaurus II (${groups('moby_groups')} groups)`)
  return parts.filter(Boolean).join(' · ') || '—'
}

export function AboutDialog({ tab, onTab, onClose }: Props): ReactElement {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [notices, setNotices] = useState<Notice[] | null>(null)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState(0)

  useEffect(() => {
    void window.mw.appInfo().then(setInfo)
    void window.mw.notices().then(setNotices)
  }, [])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (notices ?? []).filter(
      (n) => !q || n.name.toLowerCase().includes(q) || n.note.toLowerCase().includes(q)
    )
  }, [notices, query])
  const current = shown[Math.min(picked, shown.length - 1)]

  return (
    <Modal title="About MagicWords" onClose={onClose} wide>
      <div className="seg" role="tablist" aria-label="About">
        <button
          role="tab"
          aria-selected={tab === 'about'}
          className={tab === 'about' ? 'on' : ''}
          onClick={() => onTab('about')}
        >
          About
        </button>
        <button
          role="tab"
          aria-selected={tab === 'licences'}
          className={tab === 'licences' ? 'on' : ''}
          onClick={() => onTab('licences')}
        >
          Licences
        </button>
      </div>

      {tab === 'about' ? (
        <div className="about">
          <div className="about-head">
            <Logo size={72} />
            <div>
              <h3>MagicWords</h3>
              <p>Version {info?.version ?? '…'}</p>
              <p className="muted">Article spinner, rewriter and AI article writer</p>
            </div>
          </div>
          {info && (
            <table className="facts">
              <tbody>
                <tr>
                  <th>System</th>
                  <td>
                    {PLATFORM[info.platform] ?? info.platform} ({info.arch})
                  </td>
                </tr>
                <tr>
                  <th>Built with</th>
                  <td>
                    Electron {info.electron} · Chromium {info.chrome} · Node.js {info.node}
                  </td>
                </tr>
                <tr>
                  <th>Thesaurus</th>
                  <td>{thesaurusText(info.thesaurus)}</td>
                </tr>
                <tr>
                  <th>Saved tokens</th>
                  <td>{info.tokenCount.toLocaleString()}</td>
                </tr>
                <tr>
                  <th>Your data</th>
                  <td>
                    <code className="path-inline">{info.dataFolder}</code>
                  </td>
                </tr>
              </tbody>
            </table>
          )}
          <p className="muted small">
            Synonyms come from WordNet 3.1, © Princeton University. The AI features use Claude by
            Anthropic, ChatGPT models by OpenAI or Gemini by Google, and the paid checks use
            Copyscape, Originality.ai and GPTZero, each with your own account. MagicWords sends
            nothing anywhere unless you use one of those.
          </p>
          <div className="row">
            <button onClick={() => void window.mw.openDataFolder()}>Open the data folder</button>
            <button onClick={() => void window.mw.openLog()}>Open the error log</button>
            <button onClick={() => onTab('licences')}>Licences</button>
          </div>
        </div>
      ) : (
        <div className="licences">
          <p className="muted small">
            MagicWords is built with the data and open-source packages below. The notices for
            Electron and Chromium are in <code>LICENSES.chromium.html</code> in the program folder.
          </p>
          <div className="licence-split">
            <div className="licence-list">
              <input
                type="search"
                placeholder="Find a package"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setPicked(0)
                }}
                onKeyDown={(e) => e.stopPropagation()}
                aria-label="Find a package"
              />
              <ul>
                {shown.map((n, i) => (
                  <li key={n.name}>
                    <button className={n === current ? 'on' : ''} onClick={() => setPicked(i)}>
                      <span>{n.name}</span>
                      <small>{n.note}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <pre className="licence-text" aria-label="Licence text">
              {notices === null ? 'Loading…' : (current?.text ?? 'Nothing matches.')}
            </pre>
          </div>
        </div>
      )}
    </Modal>
  )
}
