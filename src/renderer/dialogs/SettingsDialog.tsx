import { useEffect, useState, type ReactElement } from 'react'
import type { AppInfo, AppSettings, LicenceStatus, Theme, UpdateStatus } from '../../shared/api'
import { Modal } from '../components/Modal'

interface Props {
  settings: AppSettings
  onChange(s: AppSettings): void
  onAiSettings(): void
  onPaidChecks(): void
  onShortcuts(): void
  onAbout(): void
  onClose(): void
}

const THEMES: Array<[Theme, string]> = [
  ['system', 'Same as the system'],
  ['light', 'Light'],
  ['dark', 'Dark']
]
const SIZES = [12, 13, 14, 15, 16, 17, 18, 20, 22, 24]

const errText = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

export function SettingsDialog({
  settings,
  onChange,
  onAiSettings,
  onPaidChecks,
  onShortcuts,
  onAbout,
  onClose
}: Props): ReactElement {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [licence, setLicence] = useState<LicenceStatus | null>(null)
  const [update, setUpdate] = useState<UpdateStatus | null>(null)
  const [key, setKey] = useState('')
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null)

  useEffect(() => {
    void window.mw.appInfo().then(setInfo)
    void window.mw.licenceStatus().then(setLicence)
    void window.mw.updateStatus().then(setUpdate)
    return window.mw.onUpdateStatus(setUpdate)
  }, [])

  const change = (patch: Partial<AppSettings>): void => {
    void window.mw
      .saveAppSettings(patch)
      .then(onChange)
      .catch((e: unknown) => setMsg({ text: errText(e), bad: true }))
  }
  const act = async (fn: () => Promise<unknown>): Promise<void> => {
    setMsg(null)
    try {
      await fn()
    } catch (e) {
      setMsg({ text: errText(e), bad: true })
    }
  }

  const canCheck = update && ['idle', 'none', 'error'].includes(update.state)

  return (
    <Modal title="Settings" onClose={onClose}>
      <section className="settings-block">
        <h3>Appearance</h3>
        <div className="form two">
          <label>
            Theme
            <select
              value={settings.theme}
              onChange={(e) => change({ theme: e.target.value as Theme })}
              aria-label="Theme"
            >
              {THEMES.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Editor text size
            <select
              value={settings.editorFontSize}
              onChange={(e) => change({ editorFontSize: Number(e.target.value) })}
              aria-label="Editor text size"
            >
              {SIZES.map((n) => (
                <option key={n} value={n}>
                  {n} px{n === 15 ? ' (normal)' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section className="settings-block">
        <h3>Licence</h3>
        <p>{licence?.message ?? '…'}</p>
        {licence?.required && (
          <>
            {licence.keyHint && (
              <p className="muted small">
                Key ending in <code>…{licence.keyHint}</code>
                {licence.expiresAt && ` · valid until ${licence.expiresAt.slice(0, 10)}`}
              </p>
            )}
            <div className="row">
              <input
                className="grow"
                placeholder="Licence key"
                spellCheck={false}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                aria-label="Licence key"
              />
              <button
                className="primary"
                disabled={!key.trim()}
                onClick={() =>
                  void act(async () => {
                    setLicence(await window.mw.licenceActivate(key))
                    setKey('')
                  })
                }
              >
                Activate
              </button>
              {licence.keyHint && (
                <button
                  className="danger"
                  onClick={() => void act(async () => setLicence(await window.mw.licenceRemove()))}
                >
                  Remove
                </button>
              )}
            </div>
          </>
        )}
      </section>

      <section className="settings-block">
        <h3>Updates</h3>
        <p>
          You have version {info?.version ?? '…'}. {update?.message}
          {update?.state === 'downloading' && update.percent !== undefined && ` ${update.percent}%`}
        </p>
        {update && update.state !== 'off' && update.state !== 'dev' && (
          <div className="row">
            <button
              disabled={!canCheck}
              onClick={() => void act(async () => setUpdate(await window.mw.updateCheck()))}
            >
              Check now
            </button>
            {update.state === 'ready' && (
              <button className="primary" onClick={() => void act(() => window.mw.updateInstall())}>
                Restart and update
              </button>
            )}
          </div>
        )}
      </section>

      <section className="settings-block">
        <h3>Your data</h3>
        <p className="muted small">
          Projects, articles, their versions, settings and the encrypted API keys are kept in{' '}
          <code className="path-inline">{info?.dataFolder ?? '…'}</code>
        </p>
        <div className="row">
          <button onClick={() => void act(() => window.mw.openDataFolder())}>
            Open the data folder
          </button>
          <button
            onClick={() => void act(() => window.mw.openLog())}
            title="Problems MagicWords ran into. Send it along when you report a bug: it holds no article text and no keys."
          >
            Open the error log
          </button>
        </div>
      </section>

      <section className="settings-block">
        <h3>More</h3>
        <div className="row wrap">
          <button onClick={onAiSettings}>AI settings…</button>
          <button onClick={onPaidChecks}>Paid checks…</button>
          <button onClick={onShortcuts}>Keyboard shortcuts</button>
          <button onClick={onAbout}>About MagicWords</button>
        </div>
      </section>
      {msg && <p className={msg.bad ? 'error' : 'ok-text'}>{msg.text}</p>}
    </Modal>
  )
}
