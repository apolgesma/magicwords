export interface FakeRequest {
  headers: Record<string, string | string[] | undefined>
  // the request body is whatever the SDK sent: tests read many fields, so it is left loosely typed
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: Record<string, any>
  task: string
  system: string
  user: string
  url: string
}

export interface FakeReply {
  text?: string
  stopReason?: string
  status?: number
  error?: { type?: string; message?: string }
  usage?: Record<string, number>
  delayMs?: number
}

export interface FakeAnthropic {
  url: string
  requests: FakeRequest[]
  failNext(status: number, message?: string, type?: string): void
  setDelay(ms: number): void
  close(): Promise<void>
  closeAllConnections(): void
}

export function startFakeAnthropic(opts?: {
  respond?: (ctx: {
    task: string
    system: string
    user: string
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: Record<string, any>
  }) => string | FakeReply | undefined
}): Promise<FakeAnthropic>
