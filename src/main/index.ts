import { app, BrowserWindow, dialog, Menu, nativeTheme, safeStorage, shell } from 'electron'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AI_PROGRESS_CHANNEL,
  AI_STREAM_CHANNEL,
  BULK_CHANNEL,
  COMMAND_CHANNEL,
  UPDATE_CHANNEL,
  type AppCommand
} from '../shared/api'
import { ALL_PROVIDERS, type CheckProvider } from '../core/checks/types'
import { STOCK_PROVIDERS, type StockProvider } from '../core/images/stock'
import { ImageService } from './images/service'
import { AiService } from './ai/service'
import { CheckProviders } from './checks/providers'
import { ChecksService } from './checks/service'
import { KeyVault, type CryptoLike } from './ai/vault'
import { AI_PROVIDERS, PROVIDERS, type AiProvider } from '../core/ai/models'
import { registerIpc } from './ipc'
import { Services } from './services'
import { loadAppSettings, type AppSettings } from './appSettings'
import { LicenceManager } from './licence'
import { ErrorLog } from './log'
import { menuTemplate } from './menu'
import { RELEASE } from './release'
import { Updates, type UpdaterLike } from './updates'

const SELF_TEST = process.env.MW_SELFTEST === '1'
let services: Services | null = null
let mainWindow: BrowserWindow | null = null

// the self-test gets a clean, throw-away data folder on every run
const userDataDir = SELF_TEST
  ? join(app.getPath('temp'), 'magicwords-selftest')
  : app.getPath('userData')
if (SELF_TEST) rmSync(userDataDir, { recursive: true, force: true })
const log = new ErrorLog(join(userDataDir, 'logs'))
const resourcesDir = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')

process.on('uncaughtException', (e) => {
  log.error('main', e)
  if (!SELF_TEST && app.isReady()) {
    dialog.showErrorBox(
      'MagicWords hit a problem',
      `${e instanceof Error ? e.message : String(e)}\n\nThe details are in the error log (Help → Open the error log). Save your work and restart MagicWords if something no longer works.`
    )
  }
})
process.on('unhandledRejection', (e) => log.error('main (promise)', e))

const sendToWindow = (channel: string, payload: unknown): void => {
  const win = mainWindow
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

/** Light, dark or follow the system: also colours the native dialogs and the title bar. */
function applySettings(s: AppSettings): void {
  nativeTheme.themeSource = s.theme
}

/** The operating system's own encryption for the API key (DPAPI, Keychain, or the Linux keyring). */
const systemCrypto: CryptoLike = {
  isAvailable: () => {
    if (!safeStorage.isEncryptionAvailable()) return false
    // on Linux without a keyring Electron falls back to a fixed password: that is not protection
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')
      return false
    return true
  },
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (data) => safeStorage.decryptString(data)
}

function createAi(s: Services, userDataDir: string): AiService {
  const send = sendToWindow
  return new AiService({
    library: s.library,
    // one encrypted key file per company (the Anthropic one keeps its original name);
    // the self-test must never pick up a real key from the environment
    vaults: Object.fromEntries(
      AI_PROVIDERS.map((p) => [
        p,
        new KeyVault(
          join(userDataDir, p === 'anthropic' ? 'ai-key.bin' : `ai-key-${p}.bin`),
          systemCrypto,
          SELF_TEST ? {} : process.env,
          PROVIDERS[p].envVar
        )
      ])
    ) as Record<AiProvider, KeyVault>,
    events: {
      stream: (e) => send(AI_STREAM_CHANNEL, e),
      progress: (e) => send(AI_PROGRESS_CHANNEL, e),
      bulk: (state) => send(BULK_CHANNEL, state)
    },
    // only the headless self-test and the tests talk to a stand-in service
    baseURL: SELF_TEST ? process.env.MW_AI_BASE_URL : undefined,
    maxRetries: SELF_TEST ? 1 : undefined
  })
}

const CHECK_KEY_ENV: Record<CheckProvider, string> = {
  copyscape: 'COPYSCAPE_API_KEY',
  originality: 'ORIGINALITY_API_KEY',
  gptzero: 'GPTZERO_API_KEY'
}

/** The paid checks: one encrypted key file per service, like the Anthropic key. */
function createChecks(s: Services, userDataDir: string): ChecksService {
  const vaults = Object.fromEntries(
    ALL_PROVIDERS.map((p) => [
      p,
      new KeyVault(
        join(userDataDir, `check-key-${p}.bin`),
        systemCrypto,
        // the self-test must never pick up a real key from the environment
        SELF_TEST ? {} : process.env,
        CHECK_KEY_ENV[p]
      )
    ])
  ) as Record<CheckProvider, KeyVault>
  // only the headless self-test talks to a stand-in service
  const fake = SELF_TEST ? process.env.MW_CHECKS_BASE_URL : undefined
  return new ChecksService({
    library: s.library,
    vaults,
    providers: new CheckProviders({
      baseUrls: fake ? { copyscape: fake, originality: `${fake}/api/v3`, gptzero: fake } : undefined
    })
  })
}

const STOCK_KEY_ENV: Record<StockProvider, string> = {
  unsplash: 'UNSPLASH_ACCESS_KEY',
  pexels: 'PEXELS_API_KEY'
}

/**
 * Pictures: the photo sites' keys (one encrypted file each, like the others) and the AI keys the
 * writing features already use. Inserted AI pictures go to Documents/MagicWords/Images, where the
 * user can find them; the self-test keeps them in its own data folder.
 */
function createImages(s: Services, ai: AiService, userDataDir: string): ImageService {
  const fake = SELF_TEST ? process.env.MW_IMAGES_BASE_URL : undefined
  return new ImageService({
    store: s.library,
    aiVaults: ai.vaults,
    stockVaults: Object.fromEntries(
      STOCK_PROVIDERS.map((p) => [
        p,
        new KeyVault(
          join(userDataDir, `image-key-${p}.bin`),
          systemCrypto,
          SELF_TEST ? {} : process.env,
          STOCK_KEY_ENV[p]
        )
      ])
    ) as Record<StockProvider, KeyVault>,
    folder: SELF_TEST
      ? join(userDataDir, 'images')
      : join(app.getPath('documents'), 'MagicWords', 'Images'),
    baseUrls: fake
      ? {
          unsplash: `${fake}/unsplash`,
          pexels: `${fake}/pexels/v1`,
          openai: `${fake}/openai/v1`,
          google: `${fake}/google/v1beta`
        }
      : undefined
  })
}

const ICON = join(resourcesDir, 'icon.png')

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'MagicWords',
    // the page background, so the window does not flash white before a dark page paints
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#14171c' : '#f6f7f9',
    // Windows and Linux show this in the title bar and task bar; macOS uses the app bundle's icon
    icon: process.platform !== 'darwin' && existsSync(ICON) ? ICON : undefined,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  })
  mainWindow = win
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  win.once('ready-to-show', () => {
    if (!SELF_TEST) win.show()
    else if (process.env.MW_SCREENSHOT || process.env.MW_VIDEO_SHOTS) {
      // a hidden window paints lazily, so screenshots would show old frames. Showing it
      // fully transparent and off-screen makes it paint normally without anything appearing.
      win.setOpacity(0)
      win.setPosition(-6000, -6000)
      win.showInactive()
    }
  })
  // never let the app window navigate away or open new windows; links go to the system browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit') return
    log.write('error', 'window', `The window stopped (${details.reason}, code ${details.exitCode})`)
    if (SELF_TEST || win.isDestroyed()) return
    const choice = dialog.showMessageBoxSync(win, {
      type: 'error',
      title: 'MagicWords',
      message: 'The MagicWords window stopped working.',
      detail:
        'Text you had not saved may be lost. Saved projects and articles are safe.\n\nReload the window to carry on.',
      buttons: ['Reload', 'Quit'],
      defaultId: 0,
      cancelId: 1
    })
    if (choice === 0) win.webContents.reload()
    else app.quit()
  })
  win.webContents.on('unresponsive', () =>
    log.write('warn', 'window', 'The window is not responding')
  )
  win.webContents.on('will-navigate', (e, url) => {
    const dev = process.env.ELECTRON_RENDERER_URL
    if (!dev || !url.startsWith(dev)) e.preventDefault()
  })

  const endTab = process.env.MW_END_TAB ?? 'synonyms'
  const query = SELF_TEST ? { selftest: '1', end: endTab } : undefined
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(
      process.env.ELECTRON_RENDERER_URL + (SELF_TEST ? `?selftest=1&end=${endTab}` : '')
    )
  } else {
    void win.loadFile(join(import.meta.dirname, '../renderer/index.html'), { query })
  }
  return win
}

const selfTestOutDir = (userDataDir: string): string => join(userDataDir, 'mass-out')
const selfTestReportDir = (userDataDir: string): string => join(userDataDir, 'report-out')
const selfTestExportDir = (userDataDir: string): string => join(userDataDir, 'export-out')

/** Checks the files the self-test exported in every format. */
async function checkExports(dir: string): Promise<Record<string, unknown>> {
  const files = existsSync(dir) ? readdirSync(dir).sort() : []
  const find = (re: RegExp): string | undefined => files.find((f) => re.test(f))
  const read = (f: string | undefined): string => (f ? readFileSync(join(dir, f), 'utf8') : '')
  const docx = find(/\.docx$/)
  let docxText = ''
  if (docx) {
    const mammoth = await import('mammoth')
    docxText = (await mammoth.extractRawText({ path: join(dir, docx) })).value
  }
  const html = read(find(/\.html$/))
  const md = read(find(/\.md$/))
  const txt = read(find(/^(?!.*-spin-tags).*\.txt$/))
  const tags = read(find(/-spin-tags\.txt$/))
  // the pictures inserted before the export: inside the Word file, and copied next to the page
  const docxPictures = docx ? readFileSync(join(dir, docx)).includes('word/media/') : false
  const htmlName = find(/\.html$/)
  const pictureDir = htmlName ? join(dir, htmlName.replace(/\.html$/, '-images')) : ''
  const copied = pictureDir && existsSync(pictureDir) ? readdirSync(pictureDir) : []
  const checks = {
    docx:
      !!docx &&
      docxText.includes('How to Brew Herbal Tea') &&
      !docxText.includes('**') &&
      docxPictures,
    html:
      html.includes('<h1>') &&
      html.includes('<title>') &&
      html.includes('<li>') &&
      html.includes('utm_source=magicwords') &&
      copied.length === 1 &&
      html.includes(`-images/${encodeURIComponent(copied[0] ?? '')}"`),
    md: md.startsWith('# ') && md.includes('-images/'),
    txt: txt.length > 0 && !txt.includes('**') && !/^#/m.test(txt),
    spinTags: tags.includes('[spin]')
  }
  return { files, copiedPictures: copied, ...checks, ok: Object.values(checks).every(Boolean) }
}

/** Opens screens from the menu bar the way a click would, and checks they appear. */
async function checkMenu(win: BrowserWindow): Promise<Record<string, unknown>> {
  const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
  const menu = Menu.getApplicationMenu()
  const out: Record<string, unknown> = {
    hasReload: JSON.stringify(menu?.items.map((i) => i.submenu?.items.map((s) => s.role))).includes(
      'reload'
    )
  }
  const screens: Array<[AppCommand, string, string]> = [
    ['about', 'About MagicWords', 'Version'],
    ['licences', 'About MagicWords', 'WordNet'],
    ['shortcuts', 'Keyboard shortcuts', 'Ctrl+O'],
    ['settings', 'Settings', 'Theme']
  ]
  for (const [id, title, text] of screens) {
    const item = menu?.getMenuItemById(id)
    if (!item) throw new Error(`the menu has no ${id} item`)
    item.click()
    out[id] = await js<boolean>(
      `new Promise((res) => { let n = 0; const t = setInterval(() => {
        const m = document.querySelector('.modal[aria-label=${JSON.stringify(title)}]')
        if (m && m.textContent.includes(${JSON.stringify(text)})) { clearInterval(t); res(true) }
        else if (++n > 100) { clearInterval(t); res(false) } }, 40) })`
    )
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); true`)
    await new Promise((r) => setTimeout(r, 150))
  }
  out.ok = !out.hasReload && screens.every(([id]) => out[id] === true)
  return out
}

/** the screens of the tutorial video, in the order the renderer must step through them */
const VIDEO_STEPS = [
  'proj0',
  'proj1',
  'start',
  'pasted',
  'word',
  'spun',
  'fastspin',
  'tab1',
  'tab2',
  'v1',
  'v2',
  'spintax',
  'rewrite',
  'mass',
  'keywords',
  'seo',
  'geo',
  'quality',
  'ai-edit',
  'ai-closed',
  'export',
  'export2'
]

/**
 * MW_VIDEO_SHOTS=<folder>: saves one 3200×1800 PNG per tutorial screen instead of running the
 * self-test. Captured through the DevTools protocol, which always paints a fresh frame.
 */
async function videoShots(win: BrowserWindow, dir: string): Promise<void> {
  const out: Record<string, unknown> = { shots: [] }
  const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
  try {
    await new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
    mkdirSync(dir, { recursive: true })
    const only = process.env.MW_VIDEO_ONLY?.split(',')
    const dbg = win.webContents.debugger
    dbg.attach('1.3')
    win.setContentSize(1600, 900)
    await dbg.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: 1600,
      height: 900,
      deviceScaleFactor: 2,
      mobile: false
    })
    await js(
      `new Promise((res, rej) => { let n = 0; const t = setInterval(() => {
        if (window.__mwTest) { clearInterval(t); res(true) }
        else if (++n > 100) { clearInterval(t); rej(new Error('editor did not start')) } }, 50) })`
    )
    for (const step of VIDEO_STEPS) {
      const state = await js(`window.__mwTest.video(${JSON.stringify(step)})`)
      if (only && !only.includes(step)) continue
      const shot = (await dbg.sendCommand('Page.captureScreenshot', { format: 'png' })) as {
        data: string
      }
      const file = join(dir, `${step}.png`)
      writeFileSync(file, Buffer.from(shot.data, 'base64'))
      ;(out.shots as unknown[]).push({ file, state })
    }
    out.ok = true
    // where every button, tab and word sits in each picture, for the video's camera
    writeFileSync(join(dir, 'layout.json'), JSON.stringify(out.shots, null, 1))
  } catch (e) {
    out.ok = false
    out.error = String(e)
  }
  console.log(
    'SELFTEST ' +
      JSON.stringify({ ok: out.ok, error: out.error, shots: (out.shots as unknown[]).length })
  )
  app.exit(out.ok ? 0 : 1)
}

async function selfTest(win: BrowserWindow, s: Services): Promise<void> {
  // Exercises the real stack headlessly: native SQLite, preload bridge, IPC, renderer, editor.
  const out: Record<string, unknown> = {}
  const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
  try {
    await new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
    out.preloadApi = await js<string>('typeof window.mw?.lookupSynonyms')
    out.appInfo = await js('window.mw.appInfo()')

    const groups = await js<Array<{ synonyms: string[] }>>('window.mw.lookupSynonyms("helped")')
    out.helpedSynonyms = groups[0]?.synonyms.slice(0, 4)

    s.library.upsertToken({ phrase: 'selftest word', alternatives: ['probe'] })
    s.tokensChanged()
    out.tokenApply = await js('window.mw.applyTokens("a selftest word here", 0)')
    s.library.deleteToken('selftest word')
    s.tokensChanged()

    const text = 'The quick brown fox will take care of the big dog.'
    const ranges = await js<Array<{ start: number; end: number }>>(
      `window.mw.scanSpinnable(${JSON.stringify(text)}, 0)`
    )
    out.spinnable = ranges.map((r) => text.slice(r.start, r.end))
    out.spell = await js('window.mw.spellCheck(["hello","helo","wrold"])')

    // the editor: wait for it to mount, then let the renderer run its own scenario
    await js(
      `new Promise((res, rej) => { let n = 0; const t = setInterval(() => {
        if (window.__mwTest) { clearInterval(t); res(true) }
        else if (++n > 100) { clearInterval(t); rej(new Error('editor did not start')) } }, 50) })`
    )
    out.editor = await js('window.__mwTest.run()')
    out.exports = await checkExports(selfTestExportDir(s.userDataDir))
    const logText = existsSync(log.path) ? readFileSync(log.path, 'utf8') : ''
    out.errorLog = {
      written: logText.includes('selftest probe'),
      keyHidden: !logText.includes('SELFTESTSECRET')
    }

    const shot = process.env.MW_SCREENSHOT
    if (shot) {
      // a hidden window can return its last painted frame: ask for a fresh one first
      for (let i = 0; i < 3; i++) {
        win.webContents.invalidate()
        await new Promise((r) => setTimeout(r, 250))
      }
      writeFileSync(shot, (await win.webContents.capturePage()).toPNG())
      out.screenshot = shot
      // what the page held when the picture was taken, to tell a stale picture from a wrong page
      out.screenshotPage = await js(
        `({ title: document.title, dialog: document.querySelector('.modal h2')?.textContent ?? null })`
      )
    }
    // after the screenshot: it opens and closes screens of its own
    out.menu = await checkMenu(win)
    const outDir = selfTestOutDir(s.userDataDir)
    mkdirSync(outDir, { recursive: true })
    out.massFiles = readdirSync(outDir).length
    const reportDir = selfTestReportDir(s.userDataDir)
    out.reportFiles = existsSync(reportDir) ? readdirSync(reportDir).sort() : []
    const reports = out.reportFiles as string[]
    const htmlFile = reports.find((f) => f.endsWith('.html'))
    const pdfFile = reports.find((f) => f.endsWith('.pdf'))
    out.reportOk =
      !!htmlFile &&
      !!pdfFile &&
      readFileSync(join(reportDir, htmlFile), 'utf8').includes('Quality report') &&
      readFileSync(join(reportDir, htmlFile), 'utf8').includes('AI detectors are guesses') &&
      readFileSync(join(reportDir, pdfFile)).subarray(0, 4).toString() === '%PDF'
    const okOf = (v: unknown): boolean => (v as { ok?: boolean } | undefined)?.ok === true
    const logOk = out.errorLog as { written: boolean; keyHidden: boolean }
    out.ok =
      okOf(out.editor) &&
      okOf(out.menu) &&
      okOf(out.exports) &&
      logOk.written &&
      logOk.keyHidden &&
      out.reportOk === true &&
      out.massFiles === (out.editor as { expectMassFiles?: number } | undefined)?.expectMassFiles
  } catch (e) {
    out.ok = false
    out.error = String(e)
  }
  console.log('SELFTEST ' + JSON.stringify(out))
  app.exit(out.ok ? 0 : 1)
}

// one instance only: two windows writing to one database is asking for trouble
if (!app.requestSingleInstanceLock() && !SELF_TEST) {
  app.quit()
} else {
  app
    .whenReady()
    .then(() => {
      log.write('info', 'app', `MagicWords ${app.getVersion()} started on ${process.platform}`)
      services = new Services({
        resourcesDir,
        userDataDir,
        appVersion: app.getVersion(),
        electronVersion: process.versions.electron
      })
      const ai = createAi(services, userDataDir)
      const checks = createChecks(services, userDataDir)
      ai.bulk.setPaidChecker(checks.paidChecker())
      const images = createImages(services, ai, userDataDir)
      applySettings(loadAppSettings(services.library))

      const updates = new Updates({
        enabled: RELEASE.updates,
        packaged: app.isPackaged,
        load: async () => {
          const m = await import('electron-updater')
          return (m.autoUpdater ?? m.default.autoUpdater) as unknown as UpdaterLike
        },
        onChange: (st) => sendToWindow(UPDATE_CHANNEL, st),
        log: (m) => log.write('warn', 'updates', m)
      })
      if (RELEASE.updates && !SELF_TEST) setTimeout(() => void updates.check(), 15_000)

      registerIpc(
        services,
        ai,
        checks,
        () => mainWindow,
        {
          log,
          licence: new LicenceManager({
            store: services.library,
            required: RELEASE.licensing,
            provider: null
          }),
          updates,
          licensesDir: join(resourcesDir, 'licenses'),
          images,
          applySettings
        },
        SELF_TEST
          ? {
              // the tutorial video shows this folder on screen, so it must not name the user
              fixedOutputFolder: process.env.MW_VIDEO_OUT ?? selfTestOutDir(userDataDir),
              fixedReportFolder: selfTestReportDir(userDataDir),
              fixedExportFolder: selfTestExportDir(userDataDir)
            }
          : {}
      )
      Menu.setApplicationMenu(
        Menu.buildFromTemplate(
          menuTemplate({
            isMac: process.platform === 'darwin',
            dev: !app.isPackaged && !SELF_TEST,
            send: (command) => sendToWindow(COMMAND_CHANNEL, command),
            openLog: () => {
              log.write('info', 'app', 'Log opened from the menu')
              void shell.openPath(log.path)
            }
          })
        )
      )
      const win = createWindow()
      if (SELF_TEST && process.env.MW_VIDEO_SHOTS) void videoShots(win, process.env.MW_VIDEO_SHOTS)
      else if (SELF_TEST) void selfTest(win, services)
      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
      })
    })
    .catch((e: unknown) => {
      // Without this the app would hang with no window and no message.
      const message = e instanceof Error ? e.message : String(e)
      console.error('STARTUP FAILED', e)
      log.error('startup', e)
      if (!SELF_TEST) dialog.showErrorBox('MagicWords could not start', message)
      app.exit(1)
    })

  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  app.on('child-process-gone', (_e, d) => {
    if (d.reason !== 'clean-exit')
      log.write('warn', 'app', `${d.type} process stopped (${d.reason})`)
  })
  app.on('will-quit', () => services?.close())
}
