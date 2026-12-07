import { useState, type ReactElement } from 'react'
import type { ArticleSummary, Project, VersionSummary } from '../../shared/api'

interface Props {
  projects: Project[]
  projectId: number
  articles: ArticleSummary[]
  articleId: number | null
  /** kept versions of the open article, oldest first */
  versions: VersionSummary[]
  onOpenVersion(id: number): void
  onKeepVersion(): void
  onDeleteVersion(id: number): void
  recent: string[]
  dirty: boolean
  onSelectProject(id: number): void
  onNewProject(name: string): void
  onDeleteProject(): void
  onOpenArticle(id: number): void
  onDeleteArticle(id: number): void
  onSave(): void
  onOpenRecent(path: string): void
}

const baseName = (p: string): string => p.replace(/^.*[\\/]/, '')

export function LibraryPanel(p: Props): ReactElement {
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')

  const create = (): void => {
    if (!name.trim()) return
    p.onNewProject(name.trim())
    setName('')
    setAdding(false)
  }

  return (
    <aside className="library" aria-label="Library">
      <h3>Project</h3>
      <div className="row">
        <select
          value={p.projectId}
          onChange={(e) => p.onSelectProject(Number(e.target.value))}
          aria-label="Project"
        >
          {p.projects.map((pr) => (
            <option key={pr.id} value={pr.id}>
              {pr.name}
            </option>
          ))}
        </select>
        <button className="icon" title="New project" onClick={() => setAdding(true)}>
          ＋
        </button>
        <button
          className="icon"
          title="Delete this project and everything in it"
          onClick={p.onDeleteProject}
          disabled={p.projects.length <= 1}
        >
          🗑
        </button>
      </div>
      {adding && (
        <div className="row">
          <input
            autoFocus
            className="grow"
            placeholder="Project name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') create()
              if (e.key === 'Escape') setAdding(false)
            }}
          />
          <button onClick={create} disabled={!name.trim()}>
            Add
          </button>
        </div>
      )}

      <div className="row between">
        <h3>Articles</h3>
        <button onClick={p.onSave} title="Save the current article in this project">
          {p.articleId ? 'Update' : 'Save here'}
          {p.dirty ? ' •' : ''}
        </button>
      </div>
      <div className="list small">
        {p.articles.length === 0 && <p className="muted pad">No saved articles in this project.</p>}
        {p.articles.map((a) => (
          <div key={a.id} className={`list-row static${a.id === p.articleId ? ' current' : ''}`}>
            <button
              className="link grow"
              onClick={() => p.onOpenArticle(a.id)}
              title={`Updated ${new Date(a.updatedAt).toLocaleString()}`}
            >
              {a.title}
            </button>
            <button
              className="link"
              onClick={() => p.onDeleteArticle(a.id)}
              aria-label={`Delete ${a.title}`}
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      {p.articleId !== null && (
        <>
          <div className="row between">
            <h3>Versions</h3>
            <button onClick={p.onKeepVersion} title="Keep the article as it is now as a version">
              Keep now
            </button>
          </div>
          <div className="list small versions">
            {p.versions.length === 0 && (
              <p className="muted pad">
                None yet. Rewrite article keeps the original here automatically.
              </p>
            )}
            {[...p.versions].reverse().map((v) => (
              <div key={v.id} className="list-row static">
                <button
                  className="link grow"
                  onClick={() => p.onOpenVersion(v.id)}
                  title="Put this version in the editor (Ctrl+Z undoes it)"
                >
                  {v.label}
                  <span className="muted"> · {new Date(v.createdAt).toLocaleString()}</span>
                </button>
                <button
                  className="link"
                  onClick={() => p.onDeleteVersion(v.id)}
                  aria-label={`Delete version ${v.label}`}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      {p.recent.length > 0 && (
        <>
          <h3>Recent files</h3>
          <div className="list small">
            {p.recent.map((r) => (
              <button key={r} className="list-row" onClick={() => p.onOpenRecent(r)} title={r}>
                {baseName(r)}
              </button>
            ))}
          </div>
        </>
      )}
    </aside>
  )
}
