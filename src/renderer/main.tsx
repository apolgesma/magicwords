import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ErrorBoundary, reportError } from './components/ErrorBoundary'
import './styles.css'

// errors outside React (event handlers, timers, promises) go to the error log too
window.addEventListener('error', (e) =>
  reportError(
    e.message || 'Error in the window',
    e.error instanceof Error ? (e.error.stack ?? '') : ''
  )
)
window.addEventListener('unhandledrejection', (e) => {
  const r: unknown = e.reason
  reportError(r instanceof Error ? r.message : String(r), r instanceof Error ? (r.stack ?? '') : '')
})

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
)
