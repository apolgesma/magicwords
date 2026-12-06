import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Where the Anthropic API key lives.
 *
 * The key is encrypted with the operating system's own protection (Windows DPAPI, the macOS
 * Keychain, or the Linux keyring) and only the main process ever sees it: the page gets a
 * status and the last four characters, never the key. Where the system cannot encrypt, the key
 * is kept in memory for the session only, instead of being written to disk in the clear.
 */

export interface CryptoLike {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

export type KeySource = 'stored' | 'session' | 'env' | 'none'

export interface KeyStatus {
  hasKey: boolean
  source: KeySource
  /** last four characters, for recognising which key it is */
  hint: string
  /** the key can be saved encrypted on this computer */
  canStore: boolean
}

export class KeyError extends Error {}

export function validateKey(raw: string): string {
  const key = raw.trim()
  if (key.length < 10) throw new KeyError('That does not look like an API key: it is too short.')
  if (/\s/.test(key))
    throw new KeyError('An API key has no spaces or line breaks. Check what you pasted.')
  if (!/^[\x21-\x7e]+$/.test(key))
    throw new KeyError('An API key only has plain letters, numbers and symbols.')
  return key
}

export class KeyVault {
  private session: string | null = null

  constructor(
    private readonly file: string,
    private readonly crypto: CryptoLike,
    private readonly env: NodeJS.ProcessEnv = process.env,
    /** environment variable that supplies a key when none was saved */
    private readonly envVar: string = 'ANTHROPIC_API_KEY'
  ) {}

  private readStored(): string | null {
    if (!existsSync(this.file) || !this.crypto.isAvailable()) return null
    try {
      return this.crypto.decrypt(readFileSync(this.file))
    } catch {
      return null // unreadable (for example copied from another computer): treated as no key
    }
  }

  /** The key to use, or null. A saved key wins over a session key, which wins over the environment. */
  get(): string | null {
    return this.readStored() ?? this.session ?? (this.env[this.envVar]?.trim() || null)
  }

  status(): KeyStatus {
    const stored = this.readStored()
    const env = this.env[this.envVar]?.trim() || null
    const key = stored ?? this.session ?? env
    const source: KeySource = stored ? 'stored' : this.session ? 'session' : env ? 'env' : 'none'
    return {
      hasKey: !!key,
      source,
      hint: key ? key.slice(-4) : '',
      canStore: this.crypto.isAvailable()
    }
  }

  /** Save the key, encrypted. Throws if the system cannot encrypt: use `useForSession` then. */
  save(raw: string): void {
    const key = validateKey(raw)
    if (!this.crypto.isAvailable()) {
      throw new KeyError(
        'This computer cannot encrypt the key (no secure storage is available), so it will not be saved. You can use it until you close MagicWords.'
      )
    }
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, this.crypto.encrypt(key), { mode: 0o600 })
    try {
      chmodSync(this.file, 0o600)
    } catch {
      /* not supported on every file system */
    }
    this.session = null
  }

  useForSession(raw: string): void {
    this.session = validateKey(raw)
  }

  clear(): void {
    this.session = null
    rmSync(this.file, { force: true })
  }
}
