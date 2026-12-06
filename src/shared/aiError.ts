/**
 * Errors cross from the main process to the page as plain messages, so the error code is
 * folded into the text and read back out here. "AIERR:<code>:<message>"
 */
const PREFIX = 'AIERR:'

export function encodeAiError(code: string, message: string): string {
  return `${PREFIX}${code}:${message}`
}

export interface PageError {
  code: string
  message: string
}

/** Turns whatever the page caught into a code and a message fit to show. */
export function readIpcError(e: unknown): PageError {
  const raw = e instanceof Error ? e.message : String(e)
  // Electron wraps errors thrown in a handler: "Error invoking remote method 'x': Error: <text>"
  const text = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
  const m = new RegExp(`^${PREFIX}([a-z-]+):([\\s\\S]*)$`).exec(text)
  if (m) return { code: m[1] as string, message: (m[2] as string).trim() }
  return { code: 'unknown', message: text }
}
