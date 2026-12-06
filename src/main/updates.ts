/**
 * Automatic updates with electron-updater. Off for now (see release.ts). When switched on it
 * checks once shortly after start and when asked, downloads in the background and installs when
 * the user chooses "Restart and update" (or on the next quit).
 */

export type UpdateState =
  | 'off' // switched off in this version
  | 'dev' // not a packaged app: nothing to update
  | 'idle'
  | 'checking'
  | 'none' // up to date
  | 'downloading'
  | 'ready' // downloaded, installs on restart
  | 'error'

export interface UpdateStatus {
  state: UpdateState
  message: string
  /** the version that is available or downloaded */
  version?: string
  percent?: number
}

/** The part of electron-updater's AppUpdater that is used here. */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  on(event: 'checking-for-update', cb: () => void): unknown
  on(event: 'update-available', cb: (info: { version: string }) => void): unknown
  on(event: 'update-not-available', cb: () => void): unknown
  on(event: 'download-progress', cb: (p: { percent: number }) => void): unknown
  on(event: 'update-downloaded', cb: (info: { version: string }) => void): unknown
  on(event: 'error', cb: (e: Error) => void): unknown
  checkForUpdates(): Promise<unknown>
  quitAndInstall(): void
}

export class Updates {
  private st: UpdateStatus
  private updater: UpdaterLike | null = null

  constructor(
    private readonly opts: {
      enabled: boolean
      packaged: boolean
      load: () => Promise<UpdaterLike>
      onChange?: (s: UpdateStatus) => void
      log?: (message: string) => void
    }
  ) {
    this.st = !opts.enabled
      ? { state: 'off', message: 'Automatic updates are turned off in this version.' }
      : !opts.packaged
        ? { state: 'dev', message: 'Updates only work in the installed app.' }
        : { state: 'idle', message: 'Not checked yet.' }
  }

  status(): UpdateStatus {
    return { ...this.st }
  }

  private set(s: UpdateStatus): void {
    this.st = s
    this.opts.onChange?.(this.status())
  }

  private async get(): Promise<UpdaterLike> {
    if (this.updater) return this.updater
    const u = await this.opts.load()
    u.autoDownload = true
    u.autoInstallOnAppQuit = true
    u.on('checking-for-update', () =>
      this.set({ state: 'checking', message: 'Checking for updates…' })
    )
    u.on('update-available', (i) =>
      this.set({
        state: 'downloading',
        version: i.version,
        percent: 0,
        message: `Downloading version ${i.version}…`
      })
    )
    u.on('update-not-available', () =>
      this.set({ state: 'none', message: 'MagicWords is up to date.' })
    )
    u.on('download-progress', (p) =>
      this.set({ ...this.st, state: 'downloading', percent: Math.round(p.percent) })
    )
    u.on('update-downloaded', (i) =>
      this.set({
        state: 'ready',
        version: i.version,
        message: `Version ${i.version} is ready. It installs when you restart MagicWords.`
      })
    )
    u.on('error', (e) => {
      this.opts.log?.(`update failed: ${e.message}`)
      this.set({ state: 'error', message: 'Could not check for updates. Try again later.' })
    })
    this.updater = u
    return u
  }

  /** Look for a new version. Does nothing when updates are off or this is not an installed app. */
  async check(): Promise<UpdateStatus> {
    if (this.st.state === 'off' || this.st.state === 'dev') return this.status()
    if (
      this.st.state === 'checking' ||
      this.st.state === 'downloading' ||
      this.st.state === 'ready'
    )
      return this.status()
    try {
      await (await this.get()).checkForUpdates()
    } catch (e) {
      this.opts.log?.(`update check failed: ${e instanceof Error ? e.message : String(e)}`)
      this.set({ state: 'error', message: 'Could not check for updates. Try again later.' })
    }
    return this.status()
  }

  /** Restart now and install the downloaded version. */
  installNow(): void {
    if (this.st.state !== 'ready' || !this.updater)
      throw new Error('No update is ready to install.')
    this.updater.quitAndInstall()
  }
}
