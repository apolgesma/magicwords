import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

export type LogLevel = 'error' | 'warn' | 'info'

/**
 * Anything that looks like an API key or a secret is blanked before it is written. The log never
 * gets article text either: callers pass error messages and stack traces only.
 */
export function redact(s: string): string {
  return (
    s
      .replace(/sk-ant-[A-Za-z0-9_-]+/g, 'sk-ant-[hidden]')
      // before the rule below, which would otherwise hide only the word "Bearer"
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, '$1 [hidden]')
      .replace(
        /\b(key|token|secret|password|authorization)(["']?\s*[:=]\s*["']?)(?!Bearer |Basic )[^\s"',&]+/gi,
        '$1$2[hidden]'
      )
  )
}

/**
 * A small error log in the user's data folder (logs/magicwords.log). When it passes the size
 * limit it is renamed to magicwords.old.log and a new one is started, so it never grows without end.
 */
export class ErrorLog {
  readonly path: string
  private readonly old: string
  private failed = false

  constructor(
    readonly dir: string,
    private readonly maxBytes = 1024 * 1024,
    private readonly now: () => Date = () => new Date()
  ) {
    this.path = join(dir, 'magicwords.log')
    this.old = join(dir, 'magicwords.old.log')
  }

  write(level: LogLevel, source: string, message: string, detail?: string): void {
    if (this.failed) return
    try {
      mkdirSync(this.dir, { recursive: true })
      if (existsSync(this.path) && statSync(this.path).size > this.maxBytes) {
        rmSync(this.old, { force: true })
        renameSync(this.path, this.old)
      }
      const head = `${this.now().toISOString()} ${level.toUpperCase()} [${source}] ${message}`
      const body = detail ? `\n    ${detail.trim().split('\n').join('\n    ')}` : ''
      appendFileSync(this.path, redact(head + body).slice(0, 20_000) + '\n', 'utf8')
    } catch {
      // a log that cannot be written must never take the app down with it
      this.failed = true
    }
  }

  error(source: string, e: unknown): void {
    const err = e instanceof Error ? e : new Error(String(e))
    this.write('error', source, err.message, err.stack?.split('\n').slice(1).join('\n'))
  }
}
