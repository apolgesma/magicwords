export interface FakeCheckRequest {
  provider: 'copyscape' | 'originality' | 'gptzero'
  method: string | undefined
  path: string
  /** the query string without the Copyscape key */
  query: Record<string, string>
  bytes: number
  [extra: string]: unknown
}

export interface FakeChecks {
  url: string
  requests: FakeCheckRequest[]
  setCopyscapeBalance(v: number): void
  close(): Promise<void>
  closeAllConnections(): void
}

export const FAKE_KEYS: {
  copyscape: { username: string; key: string }
  originality: string
  gptzero: string
}

export function startFakeChecks(): Promise<FakeChecks>
