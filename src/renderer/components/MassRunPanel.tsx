import type { ReactElement } from 'react'
import type { UniquenessReport } from '../../core/seo/uniqueness'
import type { MassRun } from '../lib/useMassRun'

function ReportSummary({ report, min }: { report: UniquenessReport; min: number }): ReactElement {
  const pct = (x: number): string => `${Math.round(x * 100)}%`
  return (
    <div className="uniq-report">
      <p>
        On average <strong>{report.average}%</strong> of each article's wording is new compared with
        your original (lowest {report.lowest}%).
      </p>
      {report.tooSimilarToOriginal.length > 0 && (
        <p className="warn">
          {report.tooSimilarToOriginal.length} article
          {report.tooSimilarToOriginal.length === 1 ? ' is' : 's are'} less than {min}% different
          from the original. Add more spins, or set a minimum difference.
        </p>
      )}
      {report.similarPairs.count > 0 && (
        <p className="warn">
          {report.similarPairs.count} pair{report.similarPairs.count === 1 ? '' : 's'} of articles
          are 85% or more alike.
        </p>
      )}
      {report.libraryMatches.slice(0, 3).map((m) => (
        <p key={`${m.version}-${m.article}`} className="warn">
          Article {m.version + 1} repeats “{m.article}” ({pct(m.overlap)}).
        </p>
      ))}
      {report.libraryMatches.length > 3 && (
        <p className="warn">
          …and {report.libraryMatches.length - 3} more matches with saved articles.
        </p>
      )}
      {report.pairwiseLimitedTo && (
        <p className="muted small">
          Articles were compared with each other for the first {report.pairwiseLimitedTo} only.
        </p>
      )}
    </div>
  )
}

/** Folder picker, progress bar and result summary for a mass rewrite. */
export function MassRunPanel({
  run,
  minUniqueness = 30
}: {
  run: MassRun
  minUniqueness?: number
}): ReactElement {
  const pct =
    run.progress && run.progress.total > 0 ? (run.progress.done / run.progress.total) * 100 : 0
  const r = run.result
  return (
    <div className="mass-run">
      <div className="row">
        <button onClick={() => void run.chooseFolder()} disabled={run.running}>
          Choose folder…
        </button>
        <span className="path" title={run.folder ?? ''}>
          {run.folder ?? 'No folder chosen'}
        </span>
      </div>

      {(run.running || r) && (
        <div
          className="progress"
          role="progressbar"
          aria-valuenow={Math.round(pct)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div style={{ width: `${r ? 100 : pct}%` }} />
        </div>
      )}
      {run.running && run.progress && (
        <p className="muted">
          Writing {run.progress.done.toLocaleString()} of {run.progress.total.toLocaleString()}…
        </p>
      )}

      {run.error && <p className="error">{run.error}</p>}

      {r && (
        <div className="result">
          <p>
            <strong>{r.written.length.toLocaleString()}</strong> article
            {r.written.length === 1 ? '' : 's'} saved
            {r.cancelled ? ' (cancelled)' : ''}.
          </p>
          {r.exhausted && (
            <p className="warn">
              Only {r.generated.toLocaleString()} different versions exist, fewer than the{' '}
              {r.requested.toLocaleString()} you asked for. Add more spins for more.
            </p>
          )}
          {r.report && <ReportSummary report={r.report} min={minUniqueness || 30} />}
          {r.failed.length > 0 && (
            <p className="error">
              {r.failed.length} file{r.failed.length === 1 ? '' : 's'} could not be written:{' '}
              {r.failed[0]?.error}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
