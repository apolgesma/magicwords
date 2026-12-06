import { Component, type ErrorInfo, type ReactNode } from 'react'

let sent = 0
/** Write a page error to the error log. At most 50 per session, so a loop cannot flood it. */
export function reportError(message: string, detail = ''): void {
  if (++sent > 50) return
  try {
    void window.mw?.logError(message.slice(0, 2000), detail.slice(0, 20_000)).catch(() => undefined)
  } catch {
    // the log is a help, never a reason to fail
  }
}

/** Catches a crash in the page and offers a way back instead of a blank window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    reportError(
      `The window crashed: ${error.message}`,
      `${error.stack ?? ''}\n${info.componentStack ?? ''}`
    )
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="crash" role="alert">
        <h1>Something went wrong</h1>
        <p>
          MagicWords ran into a problem it could not recover from. Text you had not saved may be
          lost; saved projects and articles are safe.
        </p>
        <p className="muted">{this.state.error.message}</p>
        <div className="row">
          <button className="primary" onClick={() => location.reload()}>
            Reload the window
          </button>
          <button onClick={() => void window.mw.openLog()}>Open the error log</button>
        </div>
      </div>
    )
  }
}
