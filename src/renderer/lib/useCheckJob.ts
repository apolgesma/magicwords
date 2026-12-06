import { useCallback, useEffect, useRef, useState } from 'react'
import { readIpcError, type PageError } from '../../shared/aiError'

export interface CheckJob<T> {
  running: boolean
  error: PageError | null
  /** Start. Resolves to the result, or null if it failed or was cancelled (see `error`). */
  run(fn: (requestId: string) => Promise<T>): Promise<T | null>
  cancel(): void
  clearError(): void
}

/**
 * One paid check at a time: runs it, turns a failure into an error to show, and can cancel it.
 * Closing the panel mid-check cancels the request so nothing keeps running unseen.
 */
export function useCheckJob<T>(onDone?: () => void): CheckJob<T> {
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<PageError | null>(null)
  const current = useRef<string | null>(null)
  const done = useRef(onDone)
  done.current = onDone

  const run = useCallback(async (fn: (requestId: string) => Promise<T>): Promise<T | null> => {
    const id = crypto.randomUUID()
    current.current = id
    setRunning(true)
    setError(null)
    try {
      return await fn(id)
    } catch (e) {
      const pe = readIpcError(e)
      if (pe.code !== 'cancelled' && current.current === id) setError(pe)
      return null
    } finally {
      if (current.current === id) {
        setRunning(false)
        current.current = null
      }
      done.current?.()
    }
  }, [])

  const cancel = useCallback(() => {
    if (current.current) void window.mw.checksCancel(current.current)
  }, [])

  const clearError = useCallback(() => setError(null), [])

  useEffect(
    () => () => {
      if (current.current) void window.mw.checksCancel(current.current)
    },
    []
  )

  return { running, error, run, cancel, clearError }
}
