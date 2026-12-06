/// <reference types="vite/client" />
import type { MagicWordsApi, MagicWordsEvents } from '../shared/api'

declare global {
  interface Window {
    mw: MagicWordsApi & MagicWordsEvents
  }
}
