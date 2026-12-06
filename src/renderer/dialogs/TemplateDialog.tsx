import { useMemo, useState, type ReactElement } from 'react'
import {
  fillTemplate,
  findPlaceholders,
  generateOne,
  missingColumns,
  parse,
  parseTemplateCsv,
  createRng,
  type TemplateData
} from '../../core/spintax'
import { MassRunPanel } from '../components/MassRunPanel'
import { Modal } from '../components/Modal'
import { useMassRun } from '../lib/useMassRun'

interface Props {
  text: string
  title: string
  projectId: number
  onClose(): void
}

export function TemplateDialog({ text, title, projectId, onClose }: Props): ReactElement {
  const run = useMassRun()
  const [file, setFile] = useState<{ name: string; data: TemplateData } | null>(null)
  const [mode, setMode] = useState<'sets' | 'random'>('sets')
  const [count, setCount] = useState(1)
  const [pattern, setPattern] = useState('{title}-{n}.txt')
  const [name, setName] = useState(title)
  const [preview, setPreview] = useState('')

  const placeholders = useMemo(() => findPlaceholders(text), [text])
  const missing = useMemo(() => (file ? missingColumns(text, file.data.columns) : []), [text, file])
  const rows = file?.data.rows.length ?? 0
  const total = mode === 'sets' ? rows * count : count

  const choose = async (): Promise<void> => {
    const f = await window.mw.openCsvDialog()
    if (!f) return
    setFile({ name: f.name, data: parseTemplateCsv(f.text) })
    setPreview('')
  }

  const showPreview = (): void => {
    if (!file || rows === 0) return
    const rng = createRng(Date.now())
    const row = file.data.rows[rng.int(rows)] as Record<string, string>
    setPreview(fillTemplate(generateOne(parse(text).nodes, rng), row))
  }

  const valid = !!file && rows > 0 && Number.isInteger(count) && count >= 1 && total <= 10000
  return (
    <Modal
      title="CSV template"
      onClose={onClose}
      wide
      footer={
        <>
          {run.running ? (
            <button onClick={run.cancel}>Cancel</button>
          ) : (
            <button
              className="primary"
              disabled={!valid || !run.folder}
              onClick={() =>
                file &&
                void run.start({
                  text,
                  count,
                  pattern,
                  title: name,
                  projectId,
                  template: { data: file.data, mode }
                })
              }
            >
              {mode === 'sets' ? 'Create sets' : 'Rewrite'}
            </button>
          )}
          <button onClick={onClose}>Close</button>
        </>
      }
    >
      <p className="muted">
        Put <code>[column]</code> placeholders in your article, such as <code>[name]</code>, and
        fill them from a spreadsheet saved as CSV (first row = column names).
      </p>

      <div className="row">
        <button onClick={() => void choose()} disabled={run.running}>
          Choose CSV file…
        </button>
        <span className="path">{file ? `${file.name} · ${rows} rows` : 'No file chosen'}</span>
      </div>

      {file && (
        <>
          <div className="chips">
            {file.data.columns.map((c) => (
              <span
                key={c}
                className={`tag${placeholders.some((p) => p.toLowerCase() === c.toLowerCase()) ? ' on' : ''}`}
              >
                {c}
              </span>
            ))}
          </div>
          {placeholders.length === 0 && (
            <p className="warn">Your article has no [column] placeholders yet.</p>
          )}
          {missing.length > 0 && (
            <p className="error">
              No column for: {missing.map((m) => `[${m}]`).join(', ')}. They will stay as they are.
            </p>
          )}
          {file.data.incompleteRows > 0 && (
            <p className="warn">
              {file.data.incompleteRows} row{file.data.incompleteRows === 1 ? ' has' : 's have'}{' '}
              fewer fields than the header; empty values were used.
            </p>
          )}
          {rows === 0 && <p className="error">The file has no data rows.</p>}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {file.data.columns.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {file.data.rows.slice(0, 5).map((r, i) => (
                  <tr key={i}>
                    {file.data.columns.map((c) => (
                      <td key={c}>{r[c]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="form two">
            <label>
              Mode
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'sets' | 'random')}
                disabled={run.running}
              >
                <option value="sets">Create sets: one article per row</option>
                <option value="random">Rewrite: random row each time</option>
              </select>
            </label>
            <label>
              {mode === 'sets' ? 'Times through all rows' : 'How many articles'}
              <input
                type="number"
                min={1}
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
                disabled={run.running}
              />
              <small>
                {total.toLocaleString()} article{total === 1 ? '' : 's'} in total
                {total > 10000 && ' (maximum is 10,000)'}
              </small>
            </label>
            <label>
              File name
              <input
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                disabled={run.running}
              />
            </label>
            <label>
              Title
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={run.running}
              />
            </label>
          </div>

          <div className="row">
            <button onClick={showPreview}>Preview one</button>
          </div>
          {preview && <pre className="preview">{preview}</pre>}
        </>
      )}
      <MassRunPanel run={run} />
    </Modal>
  )
}
