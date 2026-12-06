export type CheckErrorCode =
  | 'no-key'
  | 'auth'
  | 'credits'
  | 'rate-limit'
  | 'too-short'
  | 'too-long'
  | 'limit'
  | 'bad-request'
  | 'network'
  | 'server'
  | 'bad-reply'
  | 'cancelled'

export class CheckError extends Error {
  constructor(
    readonly code: CheckErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'CheckError'
  }
}

/**
 * Copyscape reports failures as free text ("No credits remaining"), without codes, so the
 * words are read to pick the nearest meaning. Anything unrecognised is passed through as-is.
 */
export function classifyMessage(message: string): CheckErrorCode {
  const m = message.toLowerCase()
  if (/credit|balance|insufficient|fund|payment|quota/.test(m)) return 'credits'
  if (/spend|limit.*exceed|exceed.*limit/.test(m)) return 'limit'
  if (/rate|too many|slow down|throttl/.test(m)) return 'rate-limit'
  if (
    /user ?name|api ?key|password|authent|unauthor|forbidden|access denied|invalid key|not valid/.test(
      m
    )
  )
    return 'auth'
  if (/too short|at least|minimum/.test(m)) return 'too-short'
  if (/too long|too large|maximum|exceeds/.test(m)) return 'too-long'
  return 'bad-request'
}
