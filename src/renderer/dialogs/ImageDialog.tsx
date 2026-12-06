import { useEffect, useState, type ReactElement } from 'react'
import { formatUsd, PROVIDERS } from '../../core/ai/models'
import {
  ASPECTS,
  IMAGE_AI_PROVIDERS,
  IMAGE_QUALITIES,
  type Aspect,
  type ImageAiProvider,
  type ImageQuality
} from '../../core/images/ai'
import type { ImageContext } from '../../core/images/context'
import { imageBlock } from '../../core/images/markdown'
import {
  ORIENTATIONS,
  STOCK_NAMES,
  STOCK_PROVIDERS,
  creditLine,
  type Orientation,
  type StockPhoto,
  type StockProvider
} from '../../core/images/stock'
import { readIpcError } from '../../shared/aiError'
import type {
  GeneratedImage,
  ImagePromptResult,
  ImageSettings,
  ImagesStatus,
  StockPage
} from '../../shared/api'
import { AiErrorNote, CostLine } from '../components/AiBits'
import { Modal } from '../components/Modal'
import { useJob } from '../lib/useJob'

type Tab = StockProvider | 'ai'

interface Props {
  context: ImageContext
  keyword: string
  projectId: number
  /** the writing AI has a key (for "Suggest from the text") */
  aiReady: boolean
  /** put the Markdown for the picture into the article */
  onInsert(markdown: string, message: string): void
  onAiSettings(): void
  onSpent(): void
  onClose(): void
}

const KEY_LINK: Record<StockProvider, { url: string; text: string }> = {
  unsplash: { url: 'https://unsplash.com/developers', text: 'Get a free Unsplash access key' },
  pexels: { url: 'https://www.pexels.com/api/', text: 'Get a free Pexels API key' }
}

const SITE_NOTE: Record<StockProvider, string> = {
  unsplash:
    'Unsplash photos are free to use. MagicWords links to the photo on Unsplash and adds the credit line Unsplash asks for.',
  pexels:
    'Pexels photos are free to use. Pexels asks for a credit where possible, so MagicWords adds one.'
}

const ORIENT_LABEL: Record<Orientation, string> = {
  any: 'Any shape',
  landscape: 'Landscape',
  portrait: 'Portrait',
  square: 'Square'
}

const ASPECT_LABEL: Record<Aspect, string> = {
  landscape: 'Landscape (3:2)',
  square: 'Square',
  portrait: 'Portrait (2:3)'
}

const QUALITY_LABEL: Record<ImageQuality, string> = {
  low: 'Low (cheapest)',
  medium: 'Medium',
  high: 'High (dearest)'
}

const SOURCE_TEXT = {
  stored: 'saved (encrypted) on this computer',
  session: 'in use until you close MagicWords',
  env: 'taken from a setting of this computer',
  none: ''
} as const

/** Paste, save, test and remove a photo site's key. */
function StockKey({
  provider,
  status,
  onChanged
}: {
  provider: StockProvider
  status: ImagesStatus
  onChanged(): void
}): ReactElement {
  const k = status.keys[provider]
  const name = STOCK_NAMES[provider]
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const [open, setOpen] = useState(!k.hasKey)

  const run = async (fn: () => Promise<string>): Promise<void> => {
    setBusy(true)
    setMsg(null)
    try {
      setMsg({ text: await fn() })
      onChanged()
    } catch (e) {
      setMsg({ text: readIpcError(e).message, bad: true })
    } finally {
      setBusy(false)
    }
  }
  const save = (sessionOnly: boolean): Promise<void> =>
    run(async () => {
      await window.mw.imagesSaveKey(provider, key, sessionOnly)
      setKey('')
      setOpen(false)
      return sessionOnly ? 'The key will be used until you close MagicWords.' : 'Key saved.'
    })

  if (!open)
    return (
      <p className="muted small image-key">
        {k.hasKey ? (
          <>
            Using the {name} key ending in <code>…{k.hint}</code>, {SOURCE_TEXT[k.source]}.{' '}
          </>
        ) : null}
        <button className="link" onClick={() => setOpen(true)}>
          Change key
        </button>
        {msg && <span className={msg.bad ? ' warn-text' : ''}> {msg.text}</span>}
      </p>
    )

  return (
    <section className="settings-block image-key" aria-label={`${name} key`}>
      <p className="small">
        {k.hasKey ? (
          <>
            A key ending in <code>…{k.hint}</code> is {SOURCE_TEXT[k.source]}.
          </>
        ) : (
          <>
            Searching {name} needs a free key from {name}. Paste it here once.
          </>
        )}{' '}
        <a href={KEY_LINK[provider].url} target="_blank" rel="noreferrer">
          {KEY_LINK[provider].text}
        </a>
      </p>
      <div className="row">
        <input
          className="grow"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={`Paste your ${name} key`}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter' && key.trim() && k.canStore) void save(false)
          }}
          aria-label={`${name} key`}
        />
        <button
          className="primary"
          disabled={!key.trim() || busy || !k.canStore}
          onClick={() => void save(false)}
        >
          Save key
        </button>
        {!k.canStore && (
          <button disabled={!key.trim() || busy} onClick={() => void save(true)}>
            Use for this session only
          </button>
        )}
      </div>
      <div className="row">
        <button
          disabled={!k.hasKey || busy}
          onClick={() => void run(() => window.mw.imagesTestKey(provider, crypto.randomUUID()))}
        >
          Test the key
        </button>
        <button
          className="danger"
          disabled={!k.hasKey || k.source === 'env' || busy}
          onClick={() => {
            if (!confirm(`Remove the saved ${name} key from this computer?`)) return
            void run(async () => {
              await window.mw.imagesClearKey(provider)
              return 'Key removed.'
            })
          }}
        >
          Remove key
        </button>
        {k.hasKey && <button onClick={() => setOpen(false)}>Done</button>}
      </div>
      {msg && <p className={msg.bad ? 'warn small' : 'small'}>{msg.text}</p>}
    </section>
  )
}

export function ImageDialog({
  context,
  keyword,
  projectId,
  aiReady,
  onInsert,
  onAiSettings,
  onSpent,
  onClose
}: Props): ReactElement {
  const [status, setStatus] = useState<ImagesStatus | null>(null)
  const [tab, setTab] = useState<Tab | null>(null)
  const [query, setQuery] = useState(context.query)
  const [orientation, setOrientation] = useState<Orientation>('landscape')
  const [photos, setPhotos] = useState<StockPhoto[]>([])
  const [page, setPage] = useState<StockPage | null>(null)
  const [picked, setPicked] = useState<StockPhoto | null>(null)
  const [alt, setAlt] = useState('')
  const [prompt, setPrompt] = useState('')
  const [estimate, setEstimate] = useState<number | null>(null)
  const [customModel, setCustomModel] = useState('')
  const [inserting, setInserting] = useState(false)
  const [saveError, setSaveError] = useState('')

  const search = useJob<StockPage>()
  const suggest = useJob<ImagePromptResult & { costUsd: number }>(onSpent)
  const make = useJob<GeneratedImage>(onSpent)

  const refresh = (): void => {
    void window.mw.imagesStatus().then((s) => {
      setStatus(s)
      setTab((t) => t ?? s.settings.stockProvider)
    })
  }
  useEffect(refresh, [])

  const settings = status?.settings
  const save = (patch: Partial<ImageSettings>): void => {
    void window.mw.imagesSaveSettings(patch).then((s) => {
      setStatus((st) => (st ? { ...st, settings: s } : st))
    })
  }

  // what the next AI picture costs with the chosen settings
  useEffect(() => {
    if (!settings) return
    let live = true
    void window.mw.imagesEstimate(settings.aspect).then((usd) => live && setEstimate(usd))
    return () => {
      live = false
    }
  }, [settings])

  const pickTab = (t: Tab): void => {
    setTab(t)
    setPicked(null)
    setSaveError('')
    if (t !== 'ai' && t !== tab) {
      setPhotos([])
      setPage(null)
      search.reset()
      save({ stockProvider: t })
    }
  }

  const runSearch = async (next = false): Promise<void> => {
    if (!tab || tab === 'ai' || !query.trim()) return
    const provider = tab
    const want = next && page ? page.page + 1 : 1
    if (!next) {
      setPicked(null)
      setPhotos([])
    }
    const r = await search.run((requestId) =>
      window.mw.imagesSearch({ requestId, provider, query, page: want, orientation })
    )
    if (r) {
      setPage(r)
      setPhotos((p) =>
        next ? [...p, ...r.photos.filter((x) => !p.some((y) => y.id === x.id))] : r.photos
      )
    }
  }

  const choose = (p: StockPhoto): void => {
    setPicked(p)
    setAlt(p.alt || context.query)
  }

  const insertPhoto = (): void => {
    if (!picked) return
    if (picked.downloadLocation) void window.mw.imagesUsed(picked.provider, picked.downloadLocation)
    onInsert(
      imageBlock(alt, picked.url, creditLine(picked)),
      `Photo inserted with its ${STOCK_NAMES[picked.provider]} credit. Undo with Ctrl+Z.`
    )
  }

  const runSuggest = async (): Promise<void> => {
    const r = await suggest.run((requestId) =>
      window.mw.imagesSuggest({
        requestId,
        projectId,
        passage: context.passage,
        title: context.title || undefined,
        keyword: keyword || undefined
      })
    )
    if (r) {
      setPrompt(r.prompt)
      if (r.alt) setAlt(r.alt)
      if (r.query) setQuery(r.query)
    }
  }

  const runMake = async (): Promise<void> => {
    if (!settings) return
    setSaveError('')
    await make.run((requestId) =>
      window.mw.imagesGenerate({ requestId, projectId, prompt, aspect: settings.aspect })
    )
  }

  const insertMade = async (): Promise<void> => {
    const img = make.result
    if (!img) return
    setInserting(true)
    setSaveError('')
    try {
      const { src } = await window.mw.imagesSave(img.id, alt)
      onInsert(imageBlock(alt, src), 'Picture saved and inserted. Undo with Ctrl+Z.')
    } catch (e) {
      setSaveError(readIpcError(e).message)
    } finally {
      setInserting(false)
    }
  }

  const aiProvider: ImageAiProvider = settings?.aiProvider ?? 'openai'
  const aiName = PROVIDERS[aiProvider].name
  const hasAiKey = !!status?.aiKeys[aiProvider]
  const models = status?.models.filter((m) => m.provider === aiProvider) ?? []
  const model = settings
    ? aiProvider === 'openai'
      ? settings.openaiModel
      : settings.googleModel
    : ''
  const saveModel = (id: string): void =>
    save(aiProvider === 'openai' ? { openaiModel: id } : { googleModel: id })
  const made = make.result

  const footer =
    tab === 'ai' ? (
      <>
        {make.running ? (
          <button onClick={make.cancel}>Cancel</button>
        ) : made ? (
          <>
            <button className="primary" disabled={inserting} onClick={() => void insertMade()}>
              Insert picture
            </button>
            <button disabled={!prompt.trim() || !hasAiKey} onClick={() => void runMake()}>
              Make another
            </button>
          </>
        ) : (
          <button
            className="primary"
            disabled={!prompt.trim() || !hasAiKey || suggest.running}
            onClick={() => void runMake()}
          >
            Make picture
          </button>
        )}
        <button onClick={onClose}>Close</button>
      </>
    ) : (
      <>
        <button className="primary" disabled={!picked} onClick={insertPhoto}>
          Insert photo
        </button>
        <button onClick={onClose}>Close</button>
      </>
    )

  return (
    <Modal title="Insert image" onClose={onClose} wide footer={footer}>
      <div className="seg" role="radiogroup" aria-label="Where the picture comes from">
        {[...STOCK_PROVIDERS, 'ai' as const].map((t) => (
          <button
            key={t}
            role="radio"
            aria-checked={tab === t}
            className={tab === t ? 'on' : ''}
            onClick={() => pickTab(t)}
          >
            {t === 'ai' ? 'AI picture' : STOCK_NAMES[t]}
          </button>
        ))}
      </div>

      {!status || !tab ? (
        <p className="muted">Loading…</p>
      ) : tab !== 'ai' ? (
        <>
          <StockKey key={tab} provider={tab} status={status} onChanged={refresh} />
          <div className="row">
            <input
              className="grow"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter') void runSearch()
              }}
              placeholder="What should the photo show?"
              aria-label="Search photos"
            />
            <select
              value={orientation}
              onChange={(e) => setOrientation(e.target.value as Orientation)}
              aria-label="Shape"
            >
              {ORIENTATIONS.map((o) => (
                <option key={o} value={o}>
                  {ORIENT_LABEL[o]}
                </option>
              ))}
            </select>
            <button
              className="primary"
              disabled={!query.trim() || search.running || !status.keys[tab].hasKey}
              onClick={() => void runSearch()}
            >
              Search
            </button>
          </div>
          <AiErrorNote error={search.error} />
          {search.running && photos.length === 0 && <p className="muted">Searching…</p>}
          {page && photos.length === 0 && !search.running && (
            <p className="muted">No photos found. Try fewer or simpler words.</p>
          )}
          {photos.length > 0 && (
            <>
              <div className="photo-grid" role="listbox" aria-label="Photos">
                {photos.map((p) => (
                  <button
                    key={p.id}
                    role="option"
                    aria-selected={picked?.id === p.id}
                    className={`photo${picked?.id === p.id ? ' on' : ''}`}
                    title={`${p.alt || 'Photo'} by ${p.photographer}`}
                    onClick={() => choose(p)}
                  >
                    <img src={p.thumbUrl} alt={p.alt} loading="lazy" />
                  </button>
                ))}
              </div>
              <div className="row between">
                <span className="muted small">
                  {page ? `${page.total.toLocaleString()} photos` : ''}
                </span>
                {page && page.page < page.totalPages && (
                  <button disabled={search.running} onClick={() => void runSearch(true)}>
                    {search.running ? 'Loading…' : 'More photos'}
                  </button>
                )}
              </div>
            </>
          )}
          {picked && (
            <div className="picked">
              <label>
                Alt text (what the photo shows, for screen readers and search engines)
                <input
                  value={alt}
                  onChange={(e) => setAlt(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  aria-label="Alt text"
                  maxLength={300}
                />
              </label>
              <p className="muted small">
                Photo by{' '}
                <a href={picked.photographerUrl || picked.pageUrl} target="_blank" rel="noreferrer">
                  {picked.photographer}
                </a>{' '}
                on{' '}
                <a href={picked.pageUrl} target="_blank" rel="noreferrer">
                  {STOCK_NAMES[picked.provider]}
                </a>
                . The credit goes under the photo.
              </p>
            </div>
          )}
          <p className="muted small">{SITE_NOTE[tab]}</p>
        </>
      ) : (
        <>
          <div className="form two">
            <label>
              Made by
              <select
                value={aiProvider}
                onChange={(e) => {
                  save({ aiProvider: e.target.value as ImageAiProvider })
                  make.reset()
                }}
                disabled={make.running}
              >
                {IMAGE_AI_PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {PROVIDERS[p].name}
                    {status.aiKeys[p] ? '' : ' (no key yet)'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Model
              <select
                value={model}
                onChange={(e) => saveModel(e.target.value)}
                disabled={make.running}
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
                {!models.some((m) => m.id === model) && <option value={model}>{model}</option>}
              </select>
            </label>
            <label>
              Shape
              <select
                value={settings?.aspect}
                onChange={(e) => save({ aspect: e.target.value as Aspect })}
                disabled={make.running}
              >
                {ASPECTS.map((a) => (
                  <option key={a} value={a}>
                    {ASPECT_LABEL[a]}
                  </option>
                ))}
              </select>
            </label>
            {aiProvider === 'openai' && (
              <label>
                Detail
                <select
                  value={settings?.quality}
                  onChange={(e) => save({ quality: e.target.value as ImageQuality })}
                  disabled={make.running}
                >
                  {IMAGE_QUALITIES.map((q) => (
                    <option key={q} value={q}>
                      {QUALITY_LABEL[q]}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <details className="small">
            <summary>Use another model</summary>
            <div className="row">
              <input
                className="grow"
                value={customModel}
                onChange={(e) => setCustomModel(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder={`a ${aiName} image model id`}
                aria-label="Model id"
              />
              <button
                disabled={!/^[a-z0-9][a-z0-9._-]{1,79}$/i.test(customModel.trim())}
                onClick={() => {
                  saveModel(customModel.trim())
                  setCustomModel('')
                }}
              >
                Use it
              </button>
            </div>
            <p className="muted">
              For a model MagicWords does not know, the cost shown is that of the dearest one it
              knows from {aiName}.
            </p>
          </details>

          {!hasAiKey && (
            <div className="ai-error">
              <span>
                Add your {aiName} key in AI settings to make pictures with {aiName}.
              </span>
              <button onClick={onAiSettings}>Open AI settings</button>
            </div>
          )}

          <label className="block">
            Describe the picture
            <textarea
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="A glass teapot of chamomile tea on a wooden kitchen table, soft morning light, natural photo"
              aria-label="Picture description"
              disabled={make.running}
            />
          </label>
          <div className="row">
            <button
              disabled={!aiReady || suggest.running || make.running || !context.passage}
              title={
                aiReady
                  ? 'The writing AI reads the paragraph at the cursor (or the selection) and describes a picture for it'
                  : 'Needs an API key for your writing AI model'
              }
              onClick={() => void runSuggest()}
            >
              {suggest.running ? 'Thinking…' : 'Suggest from the text'}
            </button>
            {suggest.result && <CostLine usd={suggest.result.costUsd} />}
          </div>
          <AiErrorNote error={suggest.error} onSettings={onAiSettings} />
          {estimate !== null && (
            <p className="estimate">
              Each picture costs about <strong>{formatUsd(estimate)}</strong>{' '}
              <span className="muted">(counts towards your monthly AI limit)</span>
            </p>
          )}
          <AiErrorNote error={make.error} onSettings={onAiSettings} />
          {make.running && (
            <p className="muted">Making the picture… this can take up to a minute.</p>
          )}
          {made && (
            <div className="picked">
              <img className="made" src={made.dataUrl} alt={alt} />
              <label>
                Alt text (what the picture shows)
                <input
                  value={alt}
                  onChange={(e) => setAlt(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  aria-label="Alt text"
                  maxLength={300}
                />
              </label>
              <p className="muted small">
                {made.width}×{made.height} from {made.model}. Inserting saves it in {status.folder}.
              </p>
              <CostLine usd={made.costUsd} />
              {saveError && <p className="warn small">{saveError}</p>}
            </div>
          )}
        </>
      )}
    </Modal>
  )
}
