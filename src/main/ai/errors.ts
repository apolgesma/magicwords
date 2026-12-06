export type AiErrorCode =
  | 'no-key' // nothing to authenticate with
  | 'auth' // the key was rejected
  | 'billing' // the account has no credit
  | 'rate-limit' // too many requests
  | 'overloaded' // the service is busy or down
  | 'network' // could not reach the service
  | 'bad-request' // the service rejected the request
  | 'refused' // the model declined the request
  | 'cut-off' // the answer hit its length limit
  | 'bad-reply' // the answer could not be understood
  | 'spend-limit' // the monthly limit set in Settings
  | 'cancelled' // the user cancelled
  | 'unknown'

/** A failure with a message that is safe and useful to show to the user as it stands. */
export class AiError extends Error {
  /** text received before a cut-off or refusal, if any */
  partialText?: string

  constructor(
    readonly code: AiErrorCode,
    message: string,
    /** trying again later (or at once) might work */
    readonly retryable = false
  ) {
    super(message)
    this.name = 'AiError'
  }
}

export function isAiError(e: unknown): e is AiError {
  return e instanceof AiError
}

/** Plain-language text for any error, for showing in the interface. */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message
  return String(e)
}
