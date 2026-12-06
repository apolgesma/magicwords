/**
 * The licence-key slot. Off for now (see release.ts): `status()` reports that no key is needed and
 * the settings screen says so. To sell MagicWords, write a `LicenceProvider` for the shop that
 * issues the keys (Lemon Squeezy, Keygen, Gumroad...), pass it here and switch licensing on.
 */

export interface LicenceCheck {
  valid: boolean
  /** shown to the user: why a key was refused, or who it is licensed to */
  message: string
  /** ISO date when the licence ends, for subscriptions */
  expiresAt?: string
}

export interface LicenceProvider {
  readonly name: string
  /** asks the shop whether this key is good; may throw when offline */
  verify(key: string): Promise<LicenceCheck>
}

export type LicenceState =
  | 'not-required' // licensing is switched off
  | 'missing' // licensing is on and no key has been entered
  | 'valid'
  | 'invalid'
  | 'expired'

export interface LicenceStatus {
  required: boolean
  state: LicenceState
  /** the last characters of the key, never the whole key */
  keyHint?: string
  message: string
  expiresAt?: string
}

interface Store {
  getSetting(key: string): string | undefined
  setSetting(key: string, value: string): void
}

interface Saved {
  key: string
  state: 'valid' | 'invalid' | 'expired'
  message: string
  expiresAt?: string
  checkedAt: string
}

const KEY = 'licence'
/** Keys are short strings of letters, digits and dashes. Anything else is a typing mistake. */
const KEY_SHAPE = /^[A-Za-z0-9][A-Za-z0-9-]{7,99}$/

export class LicenceManager {
  constructor(
    private readonly opts: {
      store: Store
      required: boolean
      provider: LicenceProvider | null
      now?: () => Date
    }
  ) {}

  private now(): Date {
    return this.opts.now?.() ?? new Date()
  }

  private saved(): Saved | null {
    try {
      const v = this.opts.store.getSetting(KEY)
      return v ? (JSON.parse(v) as Saved) : null
    } catch {
      return null
    }
  }

  status(): LicenceStatus {
    if (!this.opts.required) {
      return {
        required: false,
        state: 'not-required',
        message: 'No licence key is needed: licensing is turned off in this version.'
      }
    }
    const s = this.saved()
    if (!s) return { required: true, state: 'missing', message: 'Enter your licence key.' }
    const keyHint = s.key.slice(-4)
    if (s.state === 'valid' && s.expiresAt && Date.parse(s.expiresAt) < this.now().getTime()) {
      return {
        required: true,
        state: 'expired',
        keyHint,
        expiresAt: s.expiresAt,
        message: 'Your licence has ended. Renew it, or enter a new key.'
      }
    }
    return { required: true, state: s.state, keyHint, message: s.message, expiresAt: s.expiresAt }
  }

  async activate(rawKey: string): Promise<LicenceStatus> {
    if (!this.opts.required || !this.opts.provider) {
      throw new Error('Licensing is turned off in this version: no key is needed.')
    }
    const key = rawKey.trim()
    if (!KEY_SHAPE.test(key)) {
      throw new Error('That does not look like a licence key. Copy it again from your receipt.')
    }
    const r = await this.opts.provider.verify(key)
    const state: Saved['state'] = !r.valid
      ? 'invalid'
      : r.expiresAt && Date.parse(r.expiresAt) < this.now().getTime()
        ? 'expired'
        : 'valid'
    const saved: Saved = {
      key,
      state,
      message: r.message,
      expiresAt: r.expiresAt,
      checkedAt: this.now().toISOString()
    }
    this.opts.store.setSetting(KEY, JSON.stringify(saved))
    return this.status()
  }

  remove(): LicenceStatus {
    this.opts.store.setSetting(KEY, '')
    return this.status()
  }
}
