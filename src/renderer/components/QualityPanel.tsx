import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { buildQualityReport, type LocalUniqueness } from '../../core/checks/quality'
import { qualityToHtml } from '../../core/checks/reportHtml'
import { matchRanges } from '../../core/checks/match'
import { DETECTOR_WARNING, GENERAL_TIPS, improvementTips } from '../../core/checks/tips'
import {
  PROVIDER_NAMES,
  textHash,
  type CheckKind,
  type CheckProvider
} from '../../core/checks/types'
import type { CheckEstimate, ChecksStatus, SavedDetection, SavedPlagiarism } from '../../shared/api'
import type { Checks } from '../lib/useChecks'
import { useCheckJob } from '../lib/useCheckJob'
import { CheckErrorNote, HighlightedText, ScoreBar } from './CheckBits'
import { ModeSwitch, type CheckMode } from './KeywordsPanel'
import { ScoreRing } from './CheckList'

interface Props {
  checks: Checks
  title: string
  articleId: number | null
  projectId: number
  status: ChecksStatus | null
  mode: CheckMode
  onMode(m: CheckMode): void
  onReroll(): void
  onStatusChanged(): void
  onOpenSettings(reason?: string): void
  flash(message: string): void
}

const LABEL = { good: 'Good', ok: 'Fair', weak: 'Weak', missing: 'Not checked' } as const

/** Can this service be used right now? Copyscape also needs a username. */
function ready(status: ChecksStatus | null, provider: CheckProvider): boolean {
  if (!status?.keys[provider].hasKey) return false
  return provider !== 'copyscape' || status.settings.copyscapeUsername.trim() !== ''
}

export function QualityPanel({
  checks,
  title,
  articleId,
  projectId,
  status,
  mode,
  onMode,
  onReroll,
  onStatusChanged,
  onOpenSettings,
  flash
}: Props): ReactElement {
  const [plag, setPlag] = useState<SavedPlagiarism | null>(null)
  const [det, setDet] = useState<SavedDetection | null>(null)
  const [uniq, setUniq] = useState<LocalUniqueness | null>(null)
  const [est, setEst] = useState<{
    plagiarism: CheckEstimate | null
    detect: CheckEstimate | null
  }>({
    plagiarism: null,
    detect: null
  })
  const plagJob = useCheckJob<SavedPlagiarism>(onStatusChanged)
  const detJob = useCheckJob<SavedDetection>(onStatusChanged)
  const readable = checks.readable
  const hash = useMemo(() => textHash(readable), [readable])
  const settingsKey = status
    ? `${status.settings.plagiarismProvider}|${status.settings.detectProvider}|${status.settings.copyscapeTestMode}|${status.settings.maxSpendUsd}`
    : ''

  // results saved with this article come back when it is opened
  useEffect(() => {
    setPlag(null)
    setDet(null)
    if (!articleId) return
    let live = true
    void window.mw.checksSaved(articleId).then((s) => {
      if (!live) return
      setPlag(s.plagiarism)
      setDet(s.detection)
    })
    return () => {
      live = false
    }
  }, [articleId])

  // what each check would cost, for the text as it is now
  useEffect(() => {
    if (!status) return
    let live = true
    const t = setTimeout(() => {
      const get = (kind: CheckKind): Promise<CheckEstimate> =>
        window.mw.checksEstimate(kind, checks.words)
      void Promise.all([get('plagiarism'), get('detect')]).then(([p, d]) => {
        if (live) setEst({ plagiarism: p, detect: d })
      })
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [status, checks.words, settingsKey])

  // how new the wording is compared with the project's other saved articles
  useEffect(() => {
    if (!projectId || !readable.trim()) {
      setUniq(null)
      return
    }
    let live = true
    const t = setTimeout(() => {
      void window.mw.checksLocalUniqueness(projectId, readable, articleId ?? 0).then((r) => {
        if (live) setUniq(r)
      })
    }, 500)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [projectId, articleId, readable])

  const plagStale = plag ? plag.stamp.hash !== hash : false
  const detStale = det ? det.stamp.hash !== hash : false

  const report = useMemo(
    () =>
      buildQualityReport({
        seo: checks.seo,
        geo: checks.geo,
        keywords: checks.stats,
        readability: checks.readability,
        uniqueness: uniq,
        plagiarism: plag?.result ?? null,
        plagiarismStale: plagStale,
        detection: det?.result ?? null,
        detectionStale: detStale
      }),
    [checks.seo, checks.geo, checks.stats, checks.readability, uniq, plag, det, plagStale, detStale]
  )

  const ranges = useMemo(
    () =>
      plag
        ? matchRanges(
            plag.text,
            plag.result.matches.flatMap((m) => m.matched)
          )
        : [],
    [plag]
  )

  const plagProvider = status?.settings.plagiarismProvider ?? 'copyscape'
  const detProvider = status?.settings.detectProvider ?? 'originality'

  const runPlag = (): void => {
    void plagJob.run(async (requestId) => {
      const r = await window.mw.checksRunPlagiarism({
        requestId,
        text: readable,
        articleId: articleId ?? 0,
        projectId
      })
      setPlag(r)
      return r
    })
  }
  const runDet = (): void => {
    void detJob.run(async (requestId) => {
      const r = await window.mw.checksRunDetection({
        requestId,
        text: readable,
        articleId: articleId ?? 0,
        projectId
      })
      setDet(r)
      return r
    })
  }

  const exportReport = async (format: 'html' | 'pdf'): Promise<void> => {
    const html = qualityToHtml(report, {
      title,
      generatedAt: new Date().toISOString(),
      words: checks.words,
      plagiarism: plag?.result ?? null,
      detection: det?.result ?? null
    })
    try {
      const path = await window.mw.reportExport(html, `${title} quality report`, format)
      if (!path) return
      if (articleId)
        await window.mw.checksSaveReport({
          articleId,
          projectId,
          text: readable,
          reportJson: JSON.stringify(report)
        })
      flash(`Report saved: ${path}`)
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e))
    }
  }

  const settingsFor = (p: CheckProvider): string =>
    p === 'copyscape'
      ? 'Add your Copyscape username and key to check for plagiarism.'
      : `Add your ${PROVIDER_NAMES[p]} key to use this check.`

  return (
    <div className="quality" aria-label="Quality report">
      <ModeSwitch mode={mode} onMode={onMode} onReroll={onReroll} />

      <div className="q-overall">
        {report.overall === null ? (
          <div className="muted">Nothing could be measured yet.</div>
        ) : (
          <ScoreRing score={report.overall} label="Overall quality" />
        )}
        <div className="muted small">
          {report.grade}. Based on {report.checked} of {report.total} checks; a check that has not
          been run is left out, not counted against the article.
        </div>
      </div>

      <ul className="q-parts">
        {report.parts.map((p) => (
          <li key={p.id} className={`q-part ${p.status}`} data-part={p.id}>
            <div className="q-part-head">
              <strong>{p.label}</strong>
              {p.guideOnly && <span className="tag">guide only</span>}
              {p.stale && <span className="tag warn">older text</span>}
              <span className="q-score">{p.score === null ? LABEL.missing : p.score}</span>
            </div>
            <ScoreBar score={p.score} status={p.status} />
            <div className="muted small">{p.detail}</div>
          </li>
        ))}
      </ul>

      <section className="q-card" aria-label="Web plagiarism">
        <h3>Web plagiarism</h3>
        <p className="muted small">
          Searches the web for pages that share wording with this article. It costs money each time.
        </p>
        <div className="row">
          <span className="muted">Service:</span>
          <strong>{PROVIDER_NAMES[plagProvider]}</strong>
          <button className="link" onClick={() => onOpenSettings()}>
            change
          </button>
        </div>
        {est.plagiarism && (
          <p className="estimate" title={est.plagiarism.note}>
            {est.plagiarism.text}
          </p>
        )}
        {est.plagiarism && <p className="muted small">{est.plagiarism.note}</p>}
        <div className="row">
          {ready(status, plagProvider) ? (
            <>
              <button
                className="primary"
                disabled={plagJob.running || checks.words === 0}
                onClick={runPlag}
              >
                {plagJob.running ? 'Checking…' : plag ? 'Check again' : 'Check for plagiarism'}
              </button>
              {plagJob.running && <button onClick={plagJob.cancel}>Cancel</button>}
            </>
          ) : (
            <button className="primary" onClick={() => onOpenSettings(settingsFor(plagProvider))}>
              Set up {PROVIDER_NAMES[plagProvider]}…
            </button>
          )}
        </div>
        <CheckErrorNote error={plagJob.error} onSettings={() => onOpenSettings()} />
        {plag && (
          <div className="q-result" data-result="plagiarism">
            {plag.result.testMode && (
              <p className="warn">
                Test mode: this describes a sample page, not your article. Turn test mode off in
                Paid checks settings to check your text.
              </p>
            )}
            {plagStale && (
              <p className="warn">
                The article has changed since this check. Run it again for an up-to-date result.
              </p>
            )}
            <p>
              <strong>
                {plag.result.percentMatched}%{plag.result.approximate ? ' (at least)' : ''}
              </strong>{' '}
              of {plag.result.checkedWords.toLocaleString()} checked words found on{' '}
              {plag.result.matches.length} other page{plag.result.matches.length === 1 ? '' : 's'}.{' '}
              <span className="muted small">
                {PROVIDER_NAMES[plag.result.provider]} · {new Date(plag.stamp.at).toLocaleString()}
                {plag.result.costUsd !== null && ` · cost $${plag.result.costUsd.toFixed(2)}`}
                {plag.result.credits !== null && ` · ${plag.result.credits} credits`}
              </span>
            </p>
            {plag.result.matches.length > 0 && (
              <ul className="q-matches">
                {plag.result.matches.slice(0, 15).map((m) => (
                  <li key={m.url} className="plag-match">
                    <a href={m.url} target="_blank" rel="noreferrer">
                      {m.title || m.url}
                    </a>
                    <div className="muted small">
                      {m.url}
                      {m.percent !== null
                        ? ` · ${m.percent}% of the article`
                        : m.words !== null
                          ? ` · about ${m.words} words`
                          : ''}
                    </div>
                    {m.snippet && <blockquote>{m.snippet}</blockquote>}
                  </li>
                ))}
              </ul>
            )}
            {ranges.length > 0 ? (
              <>
                <h4>Matching wording in your article</h4>
                <HighlightedText text={plag.text} ranges={ranges} />
              </>
            ) : (
              plag.result.matches.length > 0 && (
                <p className="muted small">
                  The service did not say which sentences match, so none are highlighted.
                </p>
              )
            )}
          </div>
        )}
      </section>

      <section className="q-card" aria-label="AI detection">
        <h3>AI detection</h3>
        <p className="notice">{DETECTOR_WARNING}</p>
        <div className="row">
          <span className="muted">Service:</span>
          <strong>{PROVIDER_NAMES[detProvider]}</strong>
          <button className="link" onClick={() => onOpenSettings()}>
            change
          </button>
        </div>
        {est.detect && (
          <p className="estimate" title={est.detect.note}>
            {est.detect.text}
          </p>
        )}
        {est.detect && <p className="muted small">{est.detect.note}</p>}
        <div className="row">
          {ready(status, detProvider) ? (
            <>
              <button
                className="primary"
                disabled={detJob.running || checks.words === 0}
                onClick={runDet}
              >
                {detJob.running ? 'Checking…' : det ? 'Check again' : 'Check for AI writing'}
              </button>
              {detJob.running && <button onClick={detJob.cancel}>Cancel</button>}
            </>
          ) : (
            <button className="primary" onClick={() => onOpenSettings(settingsFor(detProvider))}>
              Set up {PROVIDER_NAMES[detProvider]}…
            </button>
          )}
        </div>
        <CheckErrorNote error={detJob.error} onSettings={() => onOpenSettings()} />
        {det && (
          <div className="q-result" data-result="detection">
            {detStale && (
              <p className="warn">
                The article has changed since this check. Run it again for an up-to-date result.
              </p>
            )}
            <p>
              {det.result.headline}
              {det.result.confidence ? `. Confidence: ${det.result.confidence}` : ''}.{' '}
              <strong>{det.result.flaggedPercent}%</strong> of sentences are flagged.{' '}
              <span className="muted small">
                {PROVIDER_NAMES[det.result.provider]} · {new Date(det.stamp.at).toLocaleString()}
                {det.result.credits !== null && ` · ${det.result.credits} credits`}
              </span>
            </p>
            {det.result.sentences.some((s) => s.flagged) ? (
              <>
                <h4>Flagged sentences</h4>
                <ul className="q-sentences">
                  {det.result.sentences
                    .filter((s) => s.flagged)
                    .slice(0, 40)
                    .map((s, i) => (
                      <li key={i} className="det-sentence">
                        <span className="det-score">{Math.round(s.aiScore * 100)}%</span> {s.text}
                        <details>
                          <summary>How to improve it</summary>
                          <ul>
                            {improvementTips(s.text).map((t) => (
                              <li key={t}>{t}</li>
                            ))}
                          </ul>
                        </details>
                      </li>
                    ))}
                </ul>
                <p className="muted small">What helps any article, whoever wrote it:</p>
                <ul className="small">
                  {GENERAL_TIPS.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="muted">No sentences were flagged.</p>
            )}
          </div>
        )}
      </section>

      <div className="row q-export">
        <button onClick={() => void exportReport('html')}>Save report (web page)</button>
        <button onClick={() => void exportReport('pdf')}>Save report (PDF)</button>
        <button className="link" onClick={() => onOpenSettings()}>
          Paid checks settings
        </button>
      </div>
      {articleId === null && (
        <p className="muted small">
          This text is not a library article, so paid check results are kept only until you open
          something else. Save it to the library to keep them with it.
        </p>
      )}
    </div>
  )
}
