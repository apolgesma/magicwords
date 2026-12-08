import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadAppSettings, saveAppSettings } from '../src/main/appSettings'
import {
  deletePrompt,
  loadSavedPrompts,
  MAX_SAVED_PROMPTS,
  savePrompt,
  setDefaultPrompt
} from '../src/main/savedPrompts'
import { LicenceManager, type LicenceProvider } from '../src/main/licence'
import { ErrorLog, redact } from '../src/main/log'
import { menuTemplate } from '../src/main/menu'
import { readNotices } from '../src/main/notices'
import { RELEASE } from '../src/main/release'
import { Updates, type UpdaterLike } from '../src/main/updates'

function memoryStore(): {
  getSetting(k: string): string | undefined
  setSetting(k: string, v: string): void
} {
  const m = new Map<string, string>()
  return { getSetting: (k) => m.get(k), setSetting: (k, v) => void m.set(k, v) }
}

const dirs: string[] = []
const tempDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'mw-app-'))
  dirs.push(d)
  return d
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('release switches', () => {
  it('ships with licensing and updates off', () => {
    expect(RELEASE).toEqual({ licensing: false, updates: false })
  })
})

describe('app settings', () => {
  it('starts with the defaults and keeps valid changes only', () => {
    const store = memoryStore()
    const d = { theme: 'system', editorFontSize: 15, exportFormat: 'docx' }
    expect(loadAppSettings(store)).toEqual(d)
    expect(saveAppSettings(store, { theme: 'dark' })).toEqual({ ...d, theme: 'dark' })
    expect(
      saveAppSettings(store, { theme: 'purple', editorFontSize: 99, exportFormat: 'pdf' })
    ).toEqual({ ...d, theme: 'dark' })
    expect(saveAppSettings(store, { editorFontSize: 18 }).editorFontSize).toBe(18)
    expect(saveAppSettings(store, { exportFormat: 'md' }).exportFormat).toBe('md')
    // the [spin] tags export is gone: a saved choice of it falls back to the default
    expect(saveAppSettings(store, { exportFormat: 'spintags' }).exportFormat).toBe('md')
    expect(loadAppSettings(store)).toEqual({
      theme: 'dark',
      editorFontSize: 18,
      exportFormat: 'md'
    })
  })

  it('survives a damaged value', () => {
    const store = memoryStore()
    store.setSetting('app_settings', '{not json')
    expect(loadAppSettings(store).theme).toBe('system')
    store.setSetting('app_settings', 'null')
    expect(loadAppSettings(store).theme).toBe('system')
  })
})

describe('saved prompts', () => {
  it('saves, replaces by name, sorts, and deletes', () => {
    const store = memoryStore()
    expect(loadSavedPrompts(store)).toEqual({ prompts: [], defaultName: null })
    savePrompt(store, 'Blog  style ', '  Use British spelling. ')
    savePrompt(store, 'agency', 'Write for agencies.')
    let s = loadSavedPrompts(store)
    expect(s.prompts).toEqual([
      { name: 'agency', text: 'Write for agencies.' },
      { name: 'Blog style', text: 'Use British spelling.' }
    ])
    // the same name in another case replaces it, and takes the new spelling
    s = savePrompt(store, 'BLOG STYLE', 'First person.')
    expect(s.prompts.map((p) => p.name)).toEqual(['agency', 'BLOG STYLE'])
    expect(s.prompts[1]?.text).toBe('First person.')
    s = deletePrompt(store, 'Agency')
    expect(s.prompts.map((p) => p.name)).toEqual(['BLOG STYLE'])
  })

  it('saves a long master prompt whole', () => {
    const store = memoryStore()
    const long = '## Rule\n\nWrite well. '.repeat(2000).trim()
    savePrompt(store, 'Master', long)
    expect(loadSavedPrompts(store).prompts[0]?.text).toBe(long)
  })

  it('keeps one default, which follows renames by case and goes with a delete', () => {
    const store = memoryStore()
    savePrompt(store, 'Blog', 'a')
    savePrompt(store, 'Shop', 'b')
    expect(setDefaultPrompt(store, 'blog').defaultName).toBe('Blog')
    expect(savePrompt(store, 'BLOG', 'c').defaultName).toBe('BLOG')
    expect(savePrompt(store, 'Shop', 'd').defaultName).toBe('BLOG')
    expect(() => setDefaultPrompt(store, 'Nope')).toThrow(/no saved prompt/)
    expect(setDefaultPrompt(store, null).defaultName).toBeNull()
    setDefaultPrompt(store, 'Shop')
    expect(deletePrompt(store, 'Shop').defaultName).toBeNull()
  })

  it('refuses bad input', () => {
    const store = memoryStore()
    expect(() => savePrompt(store, '  ', 'x')).toThrow(/name/)
    expect(() => savePrompt(store, 'n'.repeat(81), 'x')).toThrow(/at most 80/)
    expect(() => savePrompt(store, 'A', ' ')).toThrow(/no text/)
    expect(() => savePrompt(store, 42, 'x')).toThrow(/name/)
    for (let i = 0; i < MAX_SAVED_PROMPTS; i++) savePrompt(store, `P${i}`, 'x')
    expect(() => savePrompt(store, 'One more', 'x')).toThrow(/at most 100/)
    // replacing one is still allowed when the list is full
    expect(savePrompt(store, 'P1', 'y').prompts).toHaveLength(MAX_SAVED_PROMPTS)
  })

  it('survives a damaged value', () => {
    const store = memoryStore()
    store.setSetting('saved_prompts', '{not json')
    expect(loadSavedPrompts(store)).toEqual({ prompts: [], defaultName: null })
    store.setSetting(
      'saved_prompts',
      JSON.stringify({
        prompts: [
          { name: 'Good', text: 'ok' },
          { name: '', text: 'x' },
          null,
          { name: 'good', text: 'dup' }
        ],
        defaultName: 'missing'
      })
    )
    expect(loadSavedPrompts(store)).toEqual({
      prompts: [{ name: 'Good', text: 'ok' }],
      defaultName: null
    })
  })
})

describe('error log', () => {
  it('blanks out keys and secrets', () => {
    expect(redact('failed with sk-ant-api03-abcDEF_123-xyz')).toBe('failed with sk-ant-[hidden]')
    expect(redact('url?key=abc123&x=1')).toBe('url?key=[hidden]&x=1')
    expect(redact('"password": "hunter2"')).toBe('"password": "[hidden]"')
    expect(redact('Authorization: Bearer abcdefghijklmnop')).toBe('Authorization: Bearer [hidden]')
    expect(redact('token=abc.def')).toBe('token=[hidden]')
    expect(redact('nothing secret here')).toBe('nothing secret here')
  })

  it('writes lines with time, level and source', () => {
    const dir = join(tempDir(), 'logs')
    const log = new ErrorLog(dir, 1024 * 1024, () => new Date('2026-12-05T10:00:00Z'))
    log.write('warn', 'ipc openArticlePath', 'That file is larger than 20 MB.')
    log.error('main', new Error('boom'))
    const text = readFileSync(log.path, 'utf8')
    expect(text).toContain(
      '2026-12-05T10:00:00.000Z WARN [ipc openArticlePath] That file is larger than 20 MB.'
    )
    expect(text).toContain('ERROR [main] boom\n    at ')
  })

  it('starts a new file when the old one is too big, keeping one old copy', () => {
    const dir = tempDir()
    const log = new ErrorLog(dir, 200)
    for (let i = 0; i < 20; i++) log.write('info', 'test', `line ${i} ${'x'.repeat(30)}`)
    expect(existsSync(join(dir, 'magicwords.old.log'))).toBe(true)
    expect(readFileSync(log.path, 'utf8').length).toBeLessThan(400)
  })

  it('never throws when the folder cannot be written', () => {
    const dir = tempDir()
    const blocker = join(dir, 'file')
    writeFileSync(blocker, 'x')
    const log = new ErrorLog(join(blocker, 'logs')) // a folder inside a file cannot exist
    expect(() => log.write('error', 'x', 'y')).not.toThrow()
  })
})

describe('licence slot', () => {
  const provider = (valid: boolean, expiresAt?: string): LicenceProvider => ({
    name: 'test',
    verify: vi.fn(async () => ({
      valid,
      message: valid ? 'Licensed to Sam' : 'Unknown key',
      expiresAt
    }))
  })

  it('needs no key while licensing is off', async () => {
    const m = new LicenceManager({ store: memoryStore(), required: false, provider: null })
    expect(m.status()).toMatchObject({ required: false, state: 'not-required' })
    await expect(m.activate('ABCD-1234-EFGH')).rejects.toThrow(/turned off/)
  })

  it('asks for a key, checks it with the shop and remembers the answer', async () => {
    const store = memoryStore()
    const p = provider(true)
    const m = new LicenceManager({ store, required: true, provider: p })
    expect(m.status().state).toBe('missing')
    await expect(m.activate('no')).rejects.toThrow(/does not look like/)
    expect(p.verify).not.toHaveBeenCalled()
    const s = await m.activate('  ABCD-1234-EFGH  ')
    expect(s).toMatchObject({ state: 'valid', keyHint: 'EFGH', message: 'Licensed to Sam' })
    expect(JSON.stringify(s)).not.toContain('ABCD-1234')
    // a new start reads the saved answer without asking the shop again
    expect(new LicenceManager({ store, required: true, provider: p }).status().state).toBe('valid')
    expect(m.remove().state).toBe('missing')
  })

  it('reports refused and ended licences', async () => {
    const bad = new LicenceManager({
      store: memoryStore(),
      required: true,
      provider: provider(false)
    })
    expect((await bad.activate('ABCD-1234-EFGH')).state).toBe('invalid')

    let now = new Date('2026-01-01')
    const sub = new LicenceManager({
      store: memoryStore(),
      required: true,
      provider: provider(true, '2026-06-30T00:00:00Z'),
      now: () => now
    })
    expect((await sub.activate('ABCD-1234-EFGH')).state).toBe('valid')
    now = new Date('2026-07-01')
    expect(sub.status().state).toBe('expired')
  })
})

describe('updates', () => {
  function fakeUpdater(): UpdaterLike & {
    emit(e: string, arg?: unknown): void
    installed: boolean
  } {
    const handlers = new Map<string, (arg?: unknown) => void>()
    const u = {
      autoDownload: false,
      autoInstallOnAppQuit: false,
      installed: false,
      on: (e: string, cb: (arg?: unknown) => void) => handlers.set(e, cb),
      emit: (e: string, arg?: unknown) => handlers.get(e)?.(arg),
      checkForUpdates: vi.fn(async () => {
        u.emit('checking-for-update')
        u.emit('update-available', { version: '0.2.0' })
        u.emit('download-progress', { percent: 41.6 })
      }),
      quitAndInstall: () => {
        u.installed = true
      }
    }
    return u as unknown as UpdaterLike & {
      emit(e: string, arg?: unknown): void
      installed: boolean
    }
  }

  it('does nothing while switched off, or outside the installed app', async () => {
    const load = vi.fn()
    const off = new Updates({ enabled: false, packaged: true, load })
    expect((await off.check()).state).toBe('off')
    const dev = new Updates({ enabled: true, packaged: false, load })
    expect((await dev.check()).state).toBe('dev')
    expect(load).not.toHaveBeenCalled()
    expect(() => off.installNow()).toThrow()
  })

  it('downloads a new version and installs it when asked', async () => {
    const u = fakeUpdater()
    const seen: string[] = []
    const up = new Updates({
      enabled: true,
      packaged: true,
      load: async () => u,
      onChange: (s) => seen.push(s.state)
    })
    const s = await up.check()
    expect(u.autoDownload).toBe(true)
    expect(s).toMatchObject({ state: 'downloading', version: '0.2.0', percent: 42 })
    expect(() => up.installNow()).toThrow(/No update/)
    u.emit('update-downloaded', { version: '0.2.0' })
    expect(up.status().state).toBe('ready')
    up.installNow()
    expect(u.installed).toBe(true)
    expect(seen).toEqual(['checking', 'downloading', 'downloading', 'ready'])
  })

  it('reports a failed check without throwing', async () => {
    const u = fakeUpdater()
    u.checkForUpdates = async () => {
      throw new Error('offline')
    }
    const log = vi.fn()
    const up = new Updates({ enabled: true, packaged: true, load: async () => u, log })
    expect((await up.check()).state).toBe('error')
    expect(log).toHaveBeenCalledWith(expect.stringContaining('offline'))
  })
})

describe('menu bar', () => {
  const ids = (items: Electron.MenuItemConstructorOptions[]): string[] =>
    items.flatMap((i) => [
      ...(i.id ? [i.id] : []),
      ...(i.role ? [`role:${i.role}`] : []),
      ...(Array.isArray(i.submenu) ? ids(i.submenu) : [])
    ])

  it('has no Reload in the released app, where it would throw away unsaved work', () => {
    const shipped = ids(
      menuTemplate({ isMac: false, dev: false, send: () => {}, openLog: () => {} })
    )
    expect(shipped).not.toContain('role:reload')
    expect(shipped).not.toContain('role:toggleDevTools')
    expect(shipped).toEqual(
      expect.arrayContaining(['open', 'export', 'settings', 'shortcuts', 'about', 'licences'])
    )
    const dev = ids(menuTemplate({ isMac: false, dev: true, send: () => {}, openLog: () => {} }))
    expect(dev).toContain('role:reload')
  })

  it('sends commands to the page and leaves the keys to it', () => {
    const send = vi.fn()
    const t = menuTemplate({ isMac: false, dev: false, send, openLog: () => {} })
    const file = t[0]?.submenu as Electron.MenuItemConstructorOptions[]
    const exp = file.find((i) => i.id === 'export')
    expect(exp?.registerAccelerator).toBe(false)
    ;(exp?.click as () => void)()
    expect(send).toHaveBeenCalledWith('export')
  })

  it('puts About and Settings in the app menu on a Mac', () => {
    const t = menuTemplate({ isMac: true, dev: false, send: () => {}, openLog: () => {} })
    expect(t[0]?.label).toBe('MagicWords')
    expect(ids([t[0] as Electron.MenuItemConstructorOptions])).toEqual(
      expect.arrayContaining(['about', 'settings', 'role:quit'])
    )
  })
})

describe('licence notices', () => {
  it('lists the data licences, then the packages', () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'WORDNET-LICENSE.txt'), 'WordNet Release 3.1')
    writeFileSync(
      join(dir, 'third-party.json'),
      JSON.stringify([{ name: 'react', version: '19.3.1', license: 'MIT', text: 'MIT License' }])
    )
    expect(readNotices(dir)).toEqual([
      { name: 'WordNet 3.1', note: expect.any(String), text: 'WordNet Release 3.1' },
      { name: 'react 19.3.1', note: 'MIT', text: 'MIT License' }
    ])
  })

  it('says how to build the package list when it is missing', () => {
    const dir = tempDir()
    mkdirSync(join(dir, 'x'))
    expect(readNotices(dir)).toEqual([
      expect.objectContaining({ text: expect.stringContaining('npm run build:licenses') })
    ])
  })
})
