import { useCallback, useEffect, useRef, useState } from 'react'
import { readIpcError, type PageError } from '../../shared/aiError'

export interface Job<T> {
  running: boolean
  error: PageError | null
  result: T | null
  /** text of the request so far, while it is being written */
  streamText: string
  progress: { done: number; total: number } | null
  /** Start. Resolves to the result, or null if it failed or was cancelled (see `error`). */
  run(fn: (requestId: string) => Promise<T>): Promise<T | null>
  cancel(): void
  reset(): void
}

/**
 * One AI job at a time for a dialog: runs it, follows its streamed text and progress, turns a
 * failure into an error to show, and can cancel it. `onDone` runs after every job (to refresh
 * the spending figure).
 */
export function useJob<T>(onDone?: () => void): Job<T> {
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<PageError | null>(null)
  const [result, setResult] = useState<T | null>(null)
  const [streamText, setStreamText] = useState('')
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const current = useRef<string | null>(null)
  const done = useRef(onDone)
  done.current = onDone

  useEffect(() => {
    const offStream = window.mw.onAiStream((e) => {
      if (e.requestId === current.current) setStreamText(e.soFar)
    })
    const offProgress = window.mw.onAiProgress((e) => {
      if (e.requestId === current.current) setProgress({ done: e.done, total: e.total })
    })
    return () => {
      offStream()
      offProgress()
    }
  }, [])

  const run = useCallback(async (fn: (requestId: string) => Promise<T>): Promise<T | null> => {
    const id = crypto.randomUUID()
    current.current = id
    setRunning(true)
    setError(null)
    setResult(null)
    setStreamText('')
    setProgress(null)
    try {
      const r = await fn(id)
      if (current.current === id) setResult(r)
      return r
    } catch (e) {
      const pe = readIpcError(e)
      if (pe.code !== 'cancelled' && current.current === id) setError(pe)
      return null
    } finally {
      if (current.current === id) {
        setRunning(false)
        setStreamText('')
        current.current = null
      }
      done.current?.()
    }
  }, [])

  const cancel = useCallback(() => {
    if (current.current) void window.mw.aiCancel(current.current)
  }, [])

  const reset = useCallback(() => {
    setError(null)
    setResult(null)
    setStreamText('')
    setProgress(null)
  }, [])

  // a dialog that closes mid-job must not leave the request running
  useEffect(
    () => () => {
      if (current.current) void window.mw.aiCancel(current.current)
    },
    []
  )

  return { running, error, result, streamText, progress, run, cancel, reset }
}
