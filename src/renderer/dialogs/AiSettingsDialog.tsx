import { useEffect, useState, type ReactElement } from 'react'
import {
  AI_PROVIDERS,
  PRICES_AS_OF,
  formatUsd,
  type AiProvider,
  type ModelId,
  type ModelInfo,
  type ProviderInfo
} from '../../core/ai/models'
import { readIpcError } from '../../shared/aiError'
import type { AiStatus, KeyStatus, Project } from '../../shared/api'
import { Modal } from '../components/Modal'

interface Props {
  status: AiStatus | null
  projects: Project[]
  /** shown at the top, for example "Add your key to use AI edit" */
  reason?: string
  onChanged(): void
  onClose(): void
}

function sourceText(k: KeyStatus, p: ProviderInfo): string {
  switch (k.source) {
    case 'stored':
      return 'saved (encrypted) on this computer'
    case 'session':
      return 'in use until you close MagicWords'
    case 'env':
      return `taken from the ${p.envVar} setting of this computer`
    default:
      return ''
  }
}

/** The key for one company: status, paste box, test and remove. */
function ProviderKey({
  provider,
  status,
  inUse,
  onChanged
}: {
  provider: ProviderInfo
  status: KeyStatus | undefined
  /** a chosen model belongs to this company */
  inUse: boolean
  onChanged(): void
}): ReactElement {
  const [key, setKey] = useState('')
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const k = status
  const id = provider.id
  const fail = (e: unknown): void => setMsg({ text: readIpcError(e).message, bad: true })

  const saveKey = async (sessionOnly: boolean): Promise<void> => {
    setBusy(true)
    setMsg(null)
    try {
      await window.mw.aiSaveKey(id, key, sessionOnly)
      setKey('')
      setMsg({
        text: sessionOnly ? 'The key will be used until you close MagicWords.' : 'Key saved.'
      })
      onChanged()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const test = async (): Promise<void> => {
    setBusy(true)
    setMsg(null)
    try {
      const r = await window.mw.aiTestKey(id)
      setMsg({
        text: `It works. Connected to ${provider.name} using ${r.model} (this check cost ${formatUsd(r.costUsd)}).`
      })
      onChanged()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (): Promise<void> => {
    if (!confirm(`Remove the saved ${provider.name} API key from this computer?`)) return
    await window.mw.aiClearKey(id)
    setMsg({ text: 'Key removed.' })
    onChanged()
  }

  return (
    <div className="provider-key" data-provider={id}>
      <div className="provider-key-head">
        <h4>
          {provider.name} ({provider.family})
        </h4>
        {inUse && <span className="tag">{k?.hasKey ? 'in use' : 'needed'}</span>}
      </div>
      {k?.hasKey ? (
        <p>
          A key ending in <code>…{k.hint}</code> is {sourceText(k, provider)}.
        </p>
      ) : (
        <p className="muted">
          No key. Get one at{' '}
          <a href={provider.keyUrl} target="_blank" rel="noreferrer">
            {provider.keySite}
          </a>{' '}
          (you will need to add some credit or billing there).
        </p>
      )}
      <div className="row">
        <input
          className="grow"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={`Paste your ${provider.name} API key (${provider.placeholder})`}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter' && key.trim() && k?.canStore) void saveKey(false)
          }}
          aria-label={`${provider.name} API key`}
        />
        <button
          className="primary"
          disabled={!key.trim() || busy || !k?.canStore}
          onClick={() => void saveKey(false)}
        >
          Save key
        </button>
        <button disabled={!k?.hasKey || busy} onClick={() => void test()}>
          Test the key
        </button>
        <button
          className="danger"
          disabled={!k?.hasKey || k.source === 'env'}
          onClick={() => void remove()}
        >
          Remove key
        </button>
      </div>
      {k && !k.canStore && (
        <div className="ai-error">
          <span>
            This computer has no secure place to keep the key, so it will not be saved to disk.
          </span>
          <button disabled={!key.trim() || busy} onClick={() => void saveKey(true)}>
            Use for this session only
          </button>
        </div>
      )}
      {msg && <p className={msg.bad ? 'error' : 'ok-text'}>{msg.text}</p>}
    </div>
  )
}

/** A model picker with the models grouped by company. */
function ModelSelect({
  value,
  models,
  providers,
  onChange
}: {
  value: ModelId
  models: readonly ModelInfo[]
  providers: AiStatus['providers'] | undefined
  onChange(id: ModelId): void
}): ReactElement {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {AI_PROVIDERS.map((p) => (
        <optgroup key={p} label={providers ? `${providers[p].name} (${providers[p].family})` : p}>
          {models
            .filter((m) => m.provider === p)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  )
}

export function AiSettingsDialog({
  status,
  projects,
  reason,
  onChanged,
  onClose
}: Props): ReactElement {
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const [quality, setQuality] = useState<ModelId>('claude-sonnet-5-5')
  const [fast, setFast] = useState<ModelId>('claude-haiku-5-5')
  const [limit, setLimit] = useState('5')
  const [fallbacks, setFallbacks] = useState(true)
  const [loadedFor, setLoadedFor] = useState<AiStatus | null>(null)

  // take the saved settings the first time the status arrives
  useEffect(() => {
    if (status && !loadedFor) {
      setQuality(status.settings.qualityModel)
      setFast(status.settings.fastModel)
      setLimit(String(status.settings.monthlyLimitUsd))
      setFallbacks(status.settings.useFallbacks)
      setLoadedFor(status)
    }
  }, [status, loadedFor])

  const saveSettings = async (): Promise<void> => {
    const n = Number(limit)
    if (!Number.isFinite(n) || n < 0) {
      setMsg({ text: 'The monthly limit must be a number: 0 or more.', bad: true })
      return
    }
    try {
      await window.mw.aiSaveSettings({
        qualityModel: quality,
        fastModel: fast,
        monthlyLimitUsd: n,
        useFallbacks: fallbacks
      })
      setMsg({ text: 'Settings saved.' })
      onChanged()
    } catch (e) {
      setMsg({ text: readIpcError(e).message, bad: true })
    }
  }

  /** model choices take effect at once, so the key warnings and the toolbar stay in step */
  const pickModel = async (which: 'qualityModel' | 'fastModel', id: ModelId): Promise<void> => {
    if (which === 'qualityModel') setQuality(id)
    else setFast(id)
    try {
      await window.mw.aiSaveSettings({ [which]: id })
      onChanged()
    } catch (e) {
      setMsg({ text: readIpcError(e).message, bad: true })
    }
  }

  const models = status?.models ?? []
  const spent = status?.usage.costUsd ?? 0
  const limitNum = Number(limit) || 0
  const pct = limitNum > 0 ? Math.min(100, (spent / limitNum) * 100) : 0
  const projectName = (id: number): string =>
    id === 0 ? 'No project' : (projects.find((p) => p.id === id)?.name ?? `Project ${id}`)
  const info = (id: ModelId): ModelInfo | undefined => models.find((x) => x.id === id)
  const price = (id: ModelId): string => {
    const m = info(id)
    return m ? `$${m.inputPerM} in / $${m.outputPerM} out per million tokens` : ''
  }
  const providerFor = (id: ModelId): AiProvider => info(id)?.provider ?? 'anthropic'
  const chosen = new Set([providerFor(quality), providerFor(fast)])
  const noKeyFor = [...chosen].filter((p) => !status?.keys[p]?.hasKey)
  const usesClaude = chosen.has('anthropic')

  return (
    <Modal
      title="AI settings"
      onClose={onClose}
      wide
      footer={<button onClick={onClose}>Close</button>}
    >
      {reason && <p className="warn">{reason}</p>}
      <p className="muted small">
        The AI features send the text you choose to the company whose model you pick (Anthropic,
        OpenAI or Google), using your own API key and your own account with them. MagicWords has no
        server and keeps nothing for itself. You only need a key for the companies you use.
      </p>

      <section className="settings-block">
        <h3>API keys</h3>
        {AI_PROVIDERS.map((p) =>
          status ? (
            <ProviderKey
              key={p}
              provider={status.providers[p]}
              status={status.keys[p]}
              inUse={chosen.has(p)}
              onChanged={onChanged}
            />
          ) : null
        )}
        <p className="muted small">
          Keys are encrypted with your computer's own protection and are only ever read by
          MagicWords' background process. They are never shown here again.
        </p>
      </section>

      <section className="settings-block">
        <h3>Models</h3>
        <div className="form two">
          <label>
            For writing and editing
            <ModelSelect
              value={quality}
              models={models}
              providers={status?.providers}
              onChange={(id) => void pickModel('qualityModel', id)}
            />
            <small>{price(quality)}</small>
          </label>
          <label>
            For quick jobs (titles, synonyms, ideas)
            <ModelSelect
              value={fast}
              models={models}
              providers={status?.providers}
              onChange={(id) => void pickModel('fastModel', id)}
            />
            <small>{price(fast)}</small>
          </label>
        </div>
        <p className="muted small">
          {info(quality)?.blurb} {info(fast) && info(fast) !== info(quality) && info(fast)?.blurb}
        </p>
        {status && noKeyFor.length > 0 && (
          <p className="warn">
            Add {noKeyFor.map((p) => `a ${status.providers[p].name}`).join(' and ')} API key above
            to use {noKeyFor.length > 1 ? 'these models' : 'this model'}.
          </p>
        )}
        <label className="check-row">
          <input
            type="checkbox"
            checked={fallbacks}
            disabled={!usesClaude}
            onChange={(e) => setFallbacks(e.target.checked)}
          />
          If Claude declines a request, let Anthropic retry it on another model (Claude only; not
          available for Haiku)
        </label>
        <p className="muted small">
          Prices as of {PRICES_AS_OF}, standard rates. Check each company's pricing page for the
          latest:{' '}
          {AI_PROVIDERS.map((p, i) =>
            status ? (
              <span key={p}>
                {i > 0 && ' · '}
                <a href={status.providers[p].pricingUrl} target="_blank" rel="noreferrer">
                  {status.providers[p].name}
                </a>
              </span>
            ) : null
          )}
        </p>
      </section>

      <section className="settings-block">
        <h3>Monthly spending limit</h3>
        <div className="row">
          <span>$</span>
          <input
            type="number"
            min={0}
            step={1}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            aria-label="Monthly limit in dollars"
            style={{ width: 110 }}
          />
          <span className="muted">
            0 means no limit. AI stops, with a message, when it would go over.
          </span>
        </div>
        <div
          className="progress"
          role="progressbar"
          aria-valuenow={Math.round(pct)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div style={{ width: `${pct}%`, background: pct >= 90 ? 'var(--danger)' : undefined }} />
        </div>
        <p className="muted small">
          Spent this month ({status?.month ?? ''}): <strong>{formatUsd(spent)}</strong>
          {limitNum > 0 && ` of ${formatUsd(limitNum)}`}. The limit counts what MagicWords has sent;
          each company's account page shows the official total.
        </p>
        <div className="row">
          <button className="primary" onClick={() => void saveSettings()}>
            Save settings
          </button>
        </div>
        {msg && <p className={msg.bad ? 'error' : 'ok-text'}>{msg.text}</p>}
      </section>

      <section className="settings-block">
        <h3>Usage this month</h3>
        {!status || status.usage.calls === 0 ? (
          <p className="muted">Nothing yet.</p>
        ) : (
          <>
            <p>
              {status.usage.calls.toLocaleString()} requests ·{' '}
              {status.usage.inputTokens.toLocaleString()} tokens in ·{' '}
              {status.usage.outputTokens.toLocaleString()} tokens out ·{' '}
              <strong>{formatUsd(status.usage.costUsd)}</strong>
            </p>
            <div className="usage-cols">
              <div>
                <h4>By task</h4>
                {status.usage.byTask.map((t) => (
                  <div key={t.task} className="usage-row">
                    <span>{t.task}</span>
                    <span className="muted">{t.calls}×</span>
                    <span>{formatUsd(t.costUsd)}</span>
                  </div>
                ))}
              </div>
              <div>
                <h4>By project</h4>
                {status.usage.byProject.map((p) => (
                  <div key={p.projectId} className="usage-row">
                    <span>{projectName(p.projectId)}</span>
                    <span>{formatUsd(p.costUsd)}</span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </section>
    </Modal>
  )
}
