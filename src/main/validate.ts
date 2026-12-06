// Input checks: everything arriving over IPC is untrusted until it has been checked here.

export const MAX_TEXT = 50 * 1024 * 1024

export function str(v: unknown, name: string, max = MAX_TEXT): string {
  if (typeof v !== 'string' || v.length > max) throw new Error(`${name} must be text`)
  return v
}

export function int(v: unknown, name: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new Error(
      `${name} must be a whole number${max < Number.MAX_SAFE_INTEGER ? ` from ${min} to ${max}` : ''}`
    )
  }
  return v
}

export function strList(v: unknown, name: string, maxItems = 100_000, maxLen = MAX_TEXT): string[] {
  if (
    !Array.isArray(v) ||
    v.length > maxItems ||
    !v.every((x) => typeof x === 'string' && x.length <= maxLen)
  ) {
    throw new Error(`${name} must be a list of text`)
  }
  return v as string[]
}

export function oneOf<T extends string>(v: unknown, name: string, allowed: readonly T[]): T {
  if (typeof v !== 'string' || !allowed.includes(v as T)) throw new Error(`${name} is not valid`)
  return v as T
}

export function obj(v: unknown, name: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`${name} is invalid`)
  return v as Record<string, unknown>
}
