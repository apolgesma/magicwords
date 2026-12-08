import { useMemo, useRef, useState, type ReactElement } from 'react'
import { assembleArticle } from '../../core/ai/assemble'
import {
  estimateArticle,
  estimateCost,
  estimateTokens,
  sectionsForWords
} from '../../core/ai/estimate'
import { formatUsd } from '../../core/ai/models'
import { FORMATS, formatSections, type ArticleFormat } from '../../core/formats'
import { FormatSelect } from '../components/FormatSelect'
import { InstructionsField } from '../components/InstructionsField'
import { wordList } from '../../core/text/readability'

const countWords = (s: string): number => wordList(s).length
import type { AiStatus, Brief, MetaResult, OutlineSection } from '../../shared/api'
import { AiErrorNote, EstimateLine } from '../components/AiBits'
import { Modal } from '../components/Modal'
import { useJob } from '../lib/useJob'

export interface WizardResult {
  markdown: string
  title: string
  metaTitle: string
  metaDescription: string
  keyword: string
  secondary: string[]
  format: ArticleFormat | ''
}

interface Props {
  projectId: number
  status: AiStatus | null
  initial: { keyword: string; secondary: string[]; format?: ArticleFormat | '' }
  onFinish(r: WizardResult): void
  onSettings(): void
  onSpent(): void
  onClose(): void
}

const STEPS = ['Brief', 'Title', 'Outline', 'Write', 'Finish'] as const
const TONES = [
  'friendly and clear',
  'professional',
  'conversational',
  'authoritative',
  'playful',
  'calm and reassuring'
]
const LENGTHS = [600, 1000, 1500, 2000]

export function ArticleWizard({
  projectId,
  status,
  initial,
  onFinish,
  onSettings,
  onSpent,
  onClose
}: Props): ReactElement {
  const [step, setStep] = useState(0)
  const [keyword, setKeyword] = useState(initial.keyword)
  const [secondary, setSecondary] = useState(initial.secondary.join(', '))
  const [audience, setAudience] = useState('')
  const [tone, setTone] = useState(TONES[0] as string)
  const [words, setWords] = useState(1000)
  const [format, setFormat] = useState<ArticleFormat | ''>(initial.format ?? '')
  const [instructions, setInstructions] = useState('')
  /** the default saved prompt is filled in once, the first time the Brief step shows */
  const [defaultLoaded, setDefaultLoaded] = useState(false)

  const [titles, setTitles] = useState<string[]>([])
  const [title, setTitle] = useState('')
  const [outline, setOutline] = useState<OutlineSection[]>([])

  const [intro, setIntro] = useState<string | null>(null)
  const [sections, setSections] = useState<Array<string | null>>([])
  const [meta, setMeta] = useState<MetaResult | null>(null)
  const [keepFaq, setKeepFaq] = useState(true)
  const [spent, setSpent] = useState(0)

  const job = useJob<unknown>(onSpent)
  const stopRequested = useRef(false)
  const models = status?.settings ?? {
    qualityModel: 'claude-sonnet-5-5',
    fastModel: 'claude-haiku-5-5'
  }
  const noKey = !status?.ready

  const brief: Brief = useMemo(
    () => ({
      keyword: keyword.trim(),
      secondary: secondary
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10),
      audience: audience.trim(),
      tone: tone.trim(),
      words,
      format: format || undefined,
      instructions: instructions.trim() || undefined
    }),
    [keyword, secondary, audience, tone, words, format, instructions]
  )
  const sectionCount = formatSections(format, sectionsForWords(words))
  const extraInputTokens = brief.instructions ? estimateTokens(brief.instructions) + 40 : 0
  const total = useMemo(
    () =>
      estimateArticle(
        { words, sections: sectionCount, extraInputTokens },
        { quality: models.qualityModel, fast: models.fastModel }
      ),
    [words, sectionCount, extraInputTokens, models.qualityModel, models.fastModel]
  )
  const addSpent = (usd: number): void => setSpent((s) => s + usd)

  // -------------------------------------------------------------------- the steps

  const makeTitles = async (): Promise<void> => {
    const r = (await job.run((requestId) =>
      window.mw.aiTitles({ requestId, projectId, brief })
    )) as { titles: string[]; costUsd: number } | null
    if (!r) return
    addSpent(r.costUsd)
    setTitles(r.titles)
    setTitle((t) => t || (r.titles.find((x) => x.length <= 65) ?? r.titles[0] ?? ''))
  }

  const makeOutline = async (): Promise<void> => {
    const hasDraft = intro !== null || sections.some(Boolean)
    if (hasDraft && !confirm('A new outline will discard the text already written. Continue?'))
      return
    const r = (await job.run((requestId) =>
      window.mw.aiOutline({ requestId, projectId, brief, title, sections: sectionCount })
    )) as {
      outline: OutlineSection[]
      costUsd: number
    } | null
    if (!r) return
    addSpent(r.costUsd)
    setOutline(r.outline)
    setIntro(null)
    setSections(r.outline.map(() => null))
    setMeta(null)
  }

  /** Writes every part that is still missing, in order. Stops at the first problem or on cancel. */
  const writeParts = async (): Promise<void> => {
    stopRequested.current = false
    let curIntro = intro
    const cur = [...sections]
    while (cur.length < outline.length) cur.push(null)
    const order: Array<{ kind: 'intro' } | { kind: 'section'; index: number }> = [
      ...(curIntro === null ? [{ kind: 'intro' as const }] : []),
      ...cur.flatMap((s, index) => (s === null ? [{ kind: 'section' as const, index }] : []))
    ]
    for (const part of order) {
      if (stopRequested.current) return
      const written = [curIntro ?? '', ...cur.slice(0, part.kind === 'section' ? part.index : 0)]
        .filter(Boolean)
        .join('\n\n')
      const r = (await job.run((requestId) =>
        window.mw.aiDraft({
          requestId,
          projectId,
          brief,
          title,
          outline,
          part,
          written: part.kind === 'intro' ? '' : written
        })
      )) as { text: string; costUsd: number } | null
      if (!r) return // an error is shown, or it was cancelled: what is done is kept
      addSpent(r.costUsd)
      if (part.kind === 'intro') {
        curIntro = r.text
        setIntro(r.text)
      } else {
        cur[part.index] = r.text
        setSections([...cur])
      }
    }
    await makeMeta(curIntro ?? '', cur as string[])
  }

  const makeMeta = async (i: string, s: string[]): Promise<void> => {
    const article = assembleArticle({ title, intro: i, sections: s, faq: [] })
    const r = (await job.run((requestId) =>
      window.mw.aiMeta({
        requestId,
        projectId,
        title,
        keyword: brief.keyword,
        article,
        instructions: brief.instructions
      })
    )) as (MetaResult & { costUsd: number }) | null
    if (!r) return
    addSpent(r.costUsd)
    setMeta({ metaTitle: r.metaTitle, metaDescription: r.metaDescription, faq: r.faq })
    setStep(4)
  }

  const stop = (): void => {
    stopRequested.current = true
    job.cancel()
  }

  const done = (intro !== null ? 1 : 0) + sections.filter(Boolean).length
  const parts = outline.length + 1
  const allWritten = intro !== null && sections.length === outline.length && sections.every(Boolean)
  const markdown = useMemo(
    () =>
      assembleArticle({
        title,
        intro: intro ?? '',
        sections: sections.filter((s): s is string => !!s),
        faq: keepFaq && meta ? meta.faq : []
      }),
    [title, intro, sections, keepFaq, meta]
  )

  // ------------------------------------------------------------------------ views

  const next = (): void => setStep((s) => Math.min(4, s + 1))
  const back = (): void => setStep((s) => Math.max(0, s - 1))
  const canNext =
    [
      brief.keyword.length > 0,
      title.trim().length > 0,
      outline.length > 0 && outline.every((o) => o.heading.trim()),
      allWritten,
      true
    ][step] ?? false

  const updateSection = (i: number, patch: Partial<OutlineSection>): void =>
    setOutline((o) => o.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const move = (i: number, d: -1 | 1): void => {
    const j = i + d
    if (j < 0 || j >= outline.length) return
    if (
      (intro !== null || sections.some(Boolean)) &&
      !confirm('Changing the order discards the text already written for the sections. Continue?')
    )
      return
    setOutline((o) => {
      const c = [...o]
      ;[c[i], c[j]] = [c[j] as OutlineSection, c[i] as OutlineSection]
      return c
    })
    setSections(outline.map(() => null))
  }

  return (
    <Modal
      title="New article"
      onClose={() => {
        stop()
        onClose()
      }}
      wide
      footer={
        <>
          <span className="flash">
            {spent > 0 ? `Spent in this wizard: ${formatUsd(spent)}` : ''}
          </span>
          {step > 0 && step < 4 && !job.running && <button onClick={back}>Back</button>}
          {step < 3 && (
            <button className="primary" onClick={next} disabled={!canNext || job.running}>
              Next
            </button>
          )}
          {step === 3 && !allWritten && !job.running && (
            <button
              className="primary"
              onClick={() => void writeParts()}
              disabled={noKey || outline.length === 0}
            >
              {done > 0 ? 'Continue writing' : 'Write the article'}
            </button>
          )}
          {step === 3 && allWritten && !meta && !job.running && (
            <button
              className="primary"
              onClick={() => void makeMeta(intro ?? '', sections as string[])}
            >
              Write the details and FAQ
            </button>
          )}
          {step === 3 && meta && !job.running && (
            <button className="primary" onClick={next}>
              Next
            </button>
          )}
          {job.running && <button onClick={stop}>Stop</button>}
          {step === 4 && meta && (
            <button
              className="primary"
              onClick={() =>
                onFinish({
                  markdown,
                  title,
                  metaTitle: meta.metaTitle,
                  metaDescription: meta.metaDescription,
                  keyword: brief.keyword,
                  secondary: brief.secondary,
                  format
                })
              }
            >
              Open in the editor
            </button>
          )}
        </>
      }
    >
      <ol className="steps" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} className={i === step ? 'on' : i < step ? 'past' : ''}>
            <span>{i + 1}</span> {s}
          </li>
        ))}
      </ol>

      {noKey && (
        <div className="ai-error">
          <span>Add an API key for your chosen AI model to write articles.</span>
          <button onClick={onSettings}>Open AI settings</button>
        </div>
      )}
      <AiErrorNote error={job.error} onSettings={onSettings} />

      {step === 0 && (
        <>
          <p className="muted">
            Tell the AI what the article is for. You will choose the title and the outline before
            any writing is paid for.
          </p>
          <div className="form">
            <label>
              Main keyword
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="What should this article be found for?"
                autoFocus
              />
            </label>
            <label>
              Secondary keywords <small>(optional, separated by commas)</small>
              <input
                value={secondary}
                onChange={(e) => setSecondary(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </label>
          </div>
          <label className="field">
            Format
            <FormatSelect value={format} onChange={setFormat} aria-label="Format" />
            <small>
              {format
                ? FORMATS[format].description
                : 'The AI chooses the structure. Pick a format to get its sections and checks.'}
            </small>
          </label>
          <div className="form two">
            <label>
              Who is it for?
              <input
                value={audience}
                onChange={(e) => setAudience(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="beginners, busy parents, small shop owners…"
              />
            </label>
            <label>
              Tone
              <input
                list="tones"
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />
              <datalist id="tones">
                {TONES.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </label>
            <label>
              Length
              <select value={words} onChange={(e) => setWords(Number(e.target.value))}>
                {LENGTHS.map((n) => (
                  <option key={n} value={n}>
                    about {n.toLocaleString()} words
                  </option>
                ))}
              </select>
              <small>{sectionCount} sections plus an introduction and an FAQ</small>
            </label>
          </div>
          <InstructionsField
            value={instructions}
            onChange={setInstructions}
            useDefault={!defaultLoaded}
            onLoaded={() => setDefaultLoaded(true)}
            hint="Added to every step (titles, outline, writing, details). They can change the writing rules but not the structure the app needs."
            placeholder={
              'Anything else the AI should follow, for example:\nUse British spelling. Write in the first person. Mention our free trial in the last section. Avoid the word "delve".'
            }
          />
          <EstimateLine range={total} label="Writing the whole article would cost" />
          <p className="muted small">
            Uses {models.qualityModel} for the writing and {models.fastModel} for titles and
            details. Change them in AI settings.
          </p>
        </>
      )}

      {step === 1 && (
        <>
          <p className="muted">Pick a title, edit it, or write your own.</p>
          <div className="row">
            <button onClick={() => void makeTitles()} disabled={noKey || job.running}>
              {titles.length ? 'Suggest more' : 'Suggest 5 titles'}
            </button>
            <span className="muted small">
              about{' '}
              {formatUsd(
                estimateCost([{ model: models.fastModel, inputTokens: 500, outputTokens: 250 }])
                  .expected
              )}
            </span>
          </div>
          {job.running && <p className="muted">Asking the AI…</p>}
          <div className="list">
            {titles.map((t) => (
              <label key={t} className={`list-row static${t === title ? ' current' : ''}`}>
                <input
                  type="radio"
                  name="title"
                  checked={t === title}
                  onChange={() => setTitle(t)}
                />
                <span className="grow">{t}</span>
                <span className="muted small">{t.length} chars</span>
              </label>
            ))}
            {titles.length === 0 && <p className="muted pad">No suggestions yet.</p>}
          </div>
          <label className="field">
            Title
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </label>
        </>
      )}

      {step === 2 && (
        <>
          <p className="muted">
            The AI proposes {sectionCount} sections. Rename them, change the points, reorder, add or
            remove. Section headings become the "##" headings.
          </p>
          <div className="row">
            <button onClick={() => void makeOutline()} disabled={noKey || job.running}>
              {outline.length ? 'Propose a new outline' : 'Propose an outline'}
            </button>
            <button
              onClick={() => {
                setOutline((o) => [...o, { heading: '', points: [] }].slice(0, 14))
                setSections((s) => [...s, null])
              }}
              disabled={outline.length >= 14}
            >
              Add a section
            </button>
          </div>
          {job.running && <p className="muted">Asking the AI…</p>}
          {outline.map((s, i) => (
            <div key={i} className="outline-card">
              <div className="row">
                <span className="tag">{i + 1}</span>
                <input
                  className="grow"
                  value={s.heading}
                  onChange={(e) => updateSection(i, { heading: e.target.value })}
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder="Section heading"
                  aria-label={`Heading ${i + 1}`}
                />
                <button
                  className="icon"
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  aria-label="Move up"
                >
                  ↑
                </button>
                <button
                  className="icon"
                  onClick={() => move(i, 1)}
                  disabled={i === outline.length - 1}
                  aria-label="Move down"
                >
                  ↓
                </button>
                <button
                  className="icon"
                  aria-label="Remove section"
                  onClick={() => {
                    setOutline((o) => o.filter((_, j) => j !== i))
                    setSections((x) => x.filter((_, j) => j !== i))
                  }}
                >
                  ✕
                </button>
              </div>
              <textarea
                rows={2}
                value={s.points.join('\n')}
                onChange={(e) =>
                  updateSection(i, { points: e.target.value.split('\n').filter((p) => p.trim()) })
                }
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="Points to cover, one per line"
                aria-label={`Points for section ${i + 1}`}
              />
            </div>
          ))}
        </>
      )}

      {step === 3 && (
        <>
          <p className="muted">
            The AI writes the introduction and then each section in turn, so you can watch it and
            stop at any time. What is finished is kept.
          </p>
          <div
            className="progress"
            role="progressbar"
            aria-valuenow={Math.round((done / parts) * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div style={{ width: `${(done / parts) * 100}%` }} />
          </div>
          <p className="muted small">
            {done} of {parts} parts written
            {!job.running && !allWritten && (
              <>
                {' · '}
                {formatUsd(
                  estimateArticle(
                    { words, sections: outline.length || sectionCount, extraInputTokens },
                    { quality: models.qualityModel, fast: models.fastModel },
                    { pickTitle: false }
                  ).expected
                )}{' '}
                expected for the whole article
              </>
            )}
          </p>
          {job.running && (
            <div className="stream-box" aria-live="polite">
              <h4>
                Writing{' '}
                {intro === null
                  ? 'the introduction'
                  : `section ${sections.findIndex((x) => x === null) + 1}`}
                …
              </h4>
              <div>{job.streamText || '…'}</div>
            </div>
          )}
          <div className="parts-list">
            {intro !== null && <PartRow label="Introduction" text={intro} />}
            {outline.map((o, i) =>
              sections[i] ? (
                <PartRow key={i} label={o.heading} text={sections[i] as string} />
              ) : null
            )}
          </div>
        </>
      )}

      {step === 4 && meta && (
        <>
          <p className="muted">
            Finished: {countWords(markdown).toLocaleString()} words. Check the details, then open it
            in the editor, where the SEO and AI-search tabs will score it.
          </p>
          <div className="form">
            <label>
              Title tag <small>({meta.metaTitle.length}/60)</small>
              <input
                value={meta.metaTitle}
                onChange={(e) => setMeta({ ...meta, metaTitle: e.target.value })}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </label>
            <label>
              Meta description <small>({meta.metaDescription.length}/160)</small>
              <textarea
                rows={2}
                value={meta.metaDescription}
                onChange={(e) => setMeta({ ...meta, metaDescription: e.target.value })}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </label>
          </div>
          <label className="check-row">
            <input
              type="checkbox"
              checked={keepFaq}
              onChange={(e) => setKeepFaq(e.target.checked)}
            />
            Add the FAQ section ({meta.faq.length} questions)
          </label>
          <textarea
            className="export-text"
            readOnly
            value={markdown}
            aria-label="The finished article"
          />
        </>
      )}
    </Modal>
  )
}

function PartRow({ label, text }: { label: string; text: string }): ReactElement {
  return (
    <details className="part-row">
      <summary>
        <strong>{label}</strong> <span className="muted small">· {countWords(text)} words</span>
      </summary>
      <pre className="preview">{text}</pre>
    </details>
  )
}
