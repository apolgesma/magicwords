import { useCallback, useEffect, useState, type ReactElement } from 'react'
import type { Keyword } from '../../shared/api'
import { Modal } from '../components/Modal'

interface Props {
  projectId: number
  projectName: string
  onChanged(): void
  onClose(): void
}

/** Words that must never be spun: brand names, product names, target keywords. */
export function KeywordsDialog({
  projectId,
  projectName,
  onChanged,
  onClose
}: Props): ReactElement {
  const [list, setList] = useState<Keyword[]>([])
  const [word, setWord] = useState('')
  const [scope, setScope] = useState<'project' | 'all'>('project')

  const load = useCallback(async () => {
    setList((await window.mw.listKeywords(projectId)).filter((k) => k.kind === 'protected'))
  }, [projectId])
  useEffect(() => void load(), [load])

  const add = async (): Promise<void> => {
    const w = word.trim()
    if (!w) return
    await window.mw.addKeyword(scope === 'all' ? 0 : projectId, 'protected', w)
    setWord('')
    await load()
    onChanged()
  }

  return (
    <Modal
      title="Protected words"
      onClose={onClose}
      footer={<button onClick={onClose}>Close</button>}
    >
      <p className="muted">
        Protected words are never replaced by saved tokens, fast spin or Replace all, and every
        rewritten version must still contain them.
      </p>
      <div className="row">
        <input
          className="grow"
          placeholder="Brand, product or keyword…"
          value={word}
          onChange={(e) => setWord(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void add()}
          aria-label="Word to protect"
        />
        <select
          value={scope}
          onChange={(e) => setScope(e.target.value as 'project' | 'all')}
          aria-label="Applies to"
        >
          <option value="project">This project ({projectName})</option>
          <option value="all">All projects</option>
        </select>
        <button className="primary" onClick={() => void add()} disabled={!word.trim()}>
          Add
        </button>
      </div>
      <div className="list">
        {list.length === 0 && <p className="muted pad">No protected words yet.</p>}
        {list.map((k) => (
          <div key={k.id} className="list-row static">
            <strong>{k.keyword}</strong>
            <span className="muted">{k.projectId === 0 ? 'all projects' : 'this project'}</span>
            <button
              className="link"
              onClick={() =>
                void window.mw.removeKeyword(k.id).then(() => {
                  void load()
                  onChanged()
                })
              }
            >
              remove
            </button>
          </div>
        ))}
      </div>
    </Modal>
  )
}
