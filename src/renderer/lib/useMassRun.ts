import { useCallback, useEffect, useState } from 'react'
import type { MassRewriteProgress, MassRewriteRequest, MassRewriteResult } from '../../shared/api'

export interface MassRun {
  folder: string | null
  running: boolean
  progress: MassRewriteProgress | null
  result: MassRewriteResult | null
  error: string | null
  chooseFolder(): Promise<void>
  start(req: MassRewriteRequest): Promise<void>
  cancel(): void
}

/** Folder choice, progress, cancel and result handling shared by the mass-rewrite dialogs. */
export function useMassRun(): MassRun {
  const [folder, setFolder] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<MassRewriteProgress | null>(null)
  const [result, setResult] = useState<MassRewriteResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => window.mw.onMassProgress(setProgress), [])

  const chooseFolder = useCallback(async () => {
    const f = await window.mw.chooseOutputFolder()
    if (f) setFolder(f)
  }, [])

  const start = useCallback(async (req: MassRewriteRequest) => {
    setRunning(true)
    setResult(null)
    setError(null)
    setProgress({ done: 0, total: req.count })
    try {
      setResult(await window.mw.massRewrite(req))
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
          : String(e)
      )
    } finally {
      setRunning(false)
    }
  }, [])

  const cancel = useCallback(() => void window.mw.cancelMassRewrite(), [])

  return { folder, running, progress, result, error, chooseFolder, start, cancel }
}
