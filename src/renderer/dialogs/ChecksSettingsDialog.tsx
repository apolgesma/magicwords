import { useEffect, useState, type ReactElement, type ReactNode } from 'react'
import {
  DETECT_PROVIDERS,
  PLAGIARISM_PROVIDERS,
  PROVIDER_NAMES,
  type CheckProvider
} from '../../core/checks/types'
import { readIpcError } from '../../shared/aiError'
import type { ChecksSettings, ChecksStatus } from '../../shared/api'
import { Modal } from '../components/Modal'

interface Props {
  status: ChecksStatus | null
  /** shown at the top, for example "Add your Copyscape key to check for plagiarism" */
  reason?: string
  onChanged(): void
  onClose(): void
}

const SOURCE_TEXT = {
  stored: 'saved (encrypted) on this computer',
  session: 'in use until you close MagicWords',
  env: 'taken from a setting of this computer',
  none: ''
} as const

const LINKS: Record<CheckProvider, { url: string; text: string }> = {
  copyscape: { url: 'https://www.copyscape.com/api-guide.php', text: 'Copyscape Premium API' },
  originality: { url: 'https://docs.originality.ai/', text: 'Originality.ai API' },
  gptzero: { url: 'https://app.gptzero.me/app/api', text: 'GPTZero API page' }
}

const BLURB: Record<CheckProvider, string> = {
  copyscape:
    'Searches the web for pages that share wording with your article. Needs a Copyscape Premium account with some credit: a username and an API key.',
  originality:
    'Checks for plagiarism and for AI-written text. Needs an Originality.ai account with API access and credits.',
  gptzero: 'Checks for AI-written text. Needs a GPTZero API plan; it does not check plagiarism.'
}

function KeyBlock({
  provider,
  status,
  extra,
  onChanged
}: {
  provider: CheckProvider
  status: ChecksStatus | null
  extra?: ReactNode
  onChanged(): void
}): ReactElement {
  const k = status?.keys[provider]
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)
  const name = PROVIDER_NAMES[provider]

  const run = async (fn: () => Promise<string | void>): Promise<void> => {
    setBusy(true)
    setMsg(null)
    try {
      const text = await fn()
      if (text) setMsg({ text })
      onChanged()
    } catch (e) {
      setMsg({ text: readIpcError(e).message, bad: true })
    } finally {
      setBusy(false)
    }
  }

  const save = (sessionOnly: boolean): Promise<void> =>
    run(async () => {
      await window.mw.checksSaveKey(provider, key, sessionOnly)
      setKey('')
      return sessionOnly ? 'The key will be used until you close MagicWords.' : 'Key saved.'
    })

  return (
    <section className="settings-block" aria-label={`${name} settings`}>
      <h3>{name}</h3>
      <p className="muted small">
        {BLURB[provider]}{' '}
        <a href={LINKS[provider].url} target="_blank" rel="noreferrer">
          {LINKS[provider].text}
        </a>
      </p>
      {extra}
      {k?.hasKey ? (
        <p>
          A key ending in <code>…{k.hint}</code> is {SOURCE_TEXT[k.source]}.
        </p>
      ) : (
        <p className="muted">No key yet.</p>
      )}
      <div className="row">
        <input
          className="grow"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={`Paste your ${name} API key`}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter' && key.trim() && k?.canStore) void save(false)
          }}
          aria-label={`${name} API key`}
        />
        <button
          className="primary"
          disabled={!key.trim() || busy || !k?.canStore}
          onClick={() => void save(false)}
        >
          Save key
        </button>
      </div>
      {k && !k.canStore && (
        <div className="ai-error">
          <span>
            This computer has no secure place to keep the key, so it will not be saved to disk.
          </span>
          <button disabled={!key.trim() || busy} onClick={() => void save(true)}>
            Use for this session only
          </button>
        </div>
      )}
      <div className="row">
        <button
          disabled={!k?.hasKey || busy}
          title="A free balance lookup: proves the key works without running a check"
          onClick={() => void run(() => window.mw.checksTestKey(provider, crypto.randomUUID()))}
        >
          Test the key
        </button>
        <button
          className="danger"
          disabled={!k?.hasKey || k.source === 'env' || busy}
          onClick={() => {
            if (!confirm(`Remove the saved ${name} key from this computer?`)) return
            void run(async () => {
              await window.mw.checksClearKey(provider)
              return 'Key removed.'
            })
          }}
        >
          Remove key
        </button>
      </div>
      {msg && <p className={msg.bad ? 'error' : 'ok-text'}>{msg.text}</p>}
    </section>
  )
}

export function ChecksSettingsDialog({ status, reason, onChanged, onClose }: Props): ReactElement {
  const [s, setS] = useState<ChecksSettings | null>(null)
  const [spend, setSpend] = useState('0.50')
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null)

  // take the saved settings the first time the status arrives
  useEffect(() => {
    if (status && !s) {
      setS(status.settings)
      setSpend(String(status.settings.maxSpendUsd))
    }
  }, [status, s])

  const set = (patch: Partial<ChecksSettings>): void =>
    setS((cur) => (cur ? { ...cur, ...patch } : cur))

  const save = async (): Promise<void> => {
    if (!s) return
    const n = Number(spend)
    if (!Number.isFinite(n) || n < 0) {
      setNote({ text: 'The spend limit must be a number: 0 or more.', bad: true })
      return
    }
    try {
      const saved = await window.mw.checksSaveSettings({ ...s, maxSpendUsd: n })
      setS(saved)
      setSpend(String(saved.maxSpendUsd))
      setNote({ text: 'Settings saved.' })
      onChanged()
    } catch (e) {
      setNote({ text: readIpcError(e).message, bad: true })
    }
  }

  return (
    <Modal
      title="Paid checks settings"
      onClose={onClose}
      wide
      footer={<button onClick={onClose}>Close</button>}
    >
      {reason && <p className="warn">{reason}</p>}
      <p className="muted small">
        Plagiarism and AI-detection checks send your article to a service you choose (Copyscape,
        Originality.ai or GPTZero), using your own account with them. Each check costs money, and
        you always see the estimate before you run one. MagicWords never runs a paid check by
        itself.
      </p>

      {s && (
        <section className="settings-block">
          <h3>Which service to use</h3>
          <div className="form two">
            <label>
              Web plagiarism
              <select
                value={s.plagiarismProvider}
                onChange={(e) =>
                  set({
                    plagiarismProvider: e.target.value as ChecksSettings['plagiarismProvider']
                  })
                }
              >
                {PLAGIARISM_PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {PROVIDER_NAMES[p]}
                    {p === 'copyscape' ? ' (recommended)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              AI detection
              <select
                value={s.detectProvider}
                onChange={(e) =>
                  set({ detectProvider: e.target.value as ChecksSettings['detectProvider'] })
                }
              >
                {DETECT_PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {PROVIDER_NAMES[p]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="row">
            <button className="primary" onClick={() => void save()}>
              Save settings
            </button>
          </div>
          {note && <p className={note.bad ? 'error' : 'ok-text'}>{note.text}</p>}
        </section>
      )}

      <KeyBlock
        provider="copyscape"
        status={status}
        onChanged={onChanged}
        extra={
          s && (
            <>
              <div className="form two">
                <label>
                  Username
                  <input
                    value={s.copyscapeUsername}
                    onChange={(e) => set({ copyscapeUsername: e.target.value })}
                    onKeyDown={(e) => e.stopPropagation()}
                    autoComplete="off"
                    aria-label="Copyscape username"
                  />
                </label>
                <label>
                  Most to spend on one check ($)
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={spend}
                    onChange={(e) => setSpend(e.target.value)}
                    onKeyDown={(e) => e.stopPropagation()}
                    aria-label="Most to spend on one Copyscape check in dollars"
                  />
                  <small>0 means no limit. Copyscape refuses a search that would cost more.</small>
                </label>
              </div>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={s.copyscapeTestMode}
                  onChange={(e) => set({ copyscapeTestMode: e.target.checked })}
                />
                Test mode: free, but it checks a sample page instead of your article (only proves
                the connection works). Turn it off to check your own text.
              </label>
              <div className="row">
                <button onClick={() => void save()}>Save username and limit</button>
              </div>
            </>
          )
        }
      />

      <KeyBlock
        provider="originality"
        status={status}
        onChanged={onChanged}
        extra={
          s && (
            <label className="form">
              AI detection model
              <select
                value={s.originalityModel}
                onChange={(e) => {
                  set({ originalityModel: e.target.value as ChecksSettings['originalityModel'] })
                  void window.mw
                    .checksSaveSettings({
                      originalityModel: e.target.value as ChecksSettings['originalityModel']
                    })
                    .then(onChanged)
                }}
                aria-label="Originality.ai model"
              >
                <option value="model-5.0">model-5.0 (default)</option>
                <option value="model-5.0-max">model-5.0-max</option>
                <option value="multilang">multilang (non-English text)</option>
              </select>
            </label>
          )
        }
      />

      <KeyBlock provider="gptzero" status={status} onChanged={onChanged} />

      <section className="settings-block">
        <h3>Spent this month ({status?.month ?? ''})</h3>
        {!status || status.spend.byProvider.length === 0 ? (
          <p className="muted">Nothing yet.</p>
        ) : (
          status.spend.byProvider.map((p) => (
            <div key={p.provider} className="usage-row">
              <span>{PROVIDER_NAMES[p.provider as CheckProvider] ?? p.provider}</span>
              <span className="muted">{p.runs}×</span>
              <span>
                {p.costUsd > 0 ? `$${p.costUsd.toFixed(2)}` : ''}
                {p.costUsd > 0 && p.credits > 0 ? ' · ' : ''}
                {p.credits > 0
                  ? `${p.credits.toLocaleString()} credit${p.credits === 1 ? '' : 's'}`
                  : ''}
                {p.costUsd === 0 && p.credits === 0 ? 'cost not reported' : ''}
              </span>
            </div>
          ))
        )}
        <p className="muted small">
          This is what each service reported to MagicWords. Your account pages with them show the
          official totals.
        </p>
      </section>
    </Modal>
  )
}
