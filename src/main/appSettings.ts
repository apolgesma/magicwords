/** General app settings: how MagicWords looks. AI and paid checks keep their own settings. */
import { isExportFormat, type ExportFormat } from '../core/export/formats'

export const THEMES = ['system', 'light', 'dark'] as const
export type Theme = (typeof THEMES)[number]

export const MIN_FONT = 12
export const MAX_FONT = 24

export interface AppSettings {
  theme: Theme
  /** editor text size in pixels */
  editorFontSize: number
  /** the export dialog opens on the format used last */
  exportFormat: ExportFormat
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'system',
  editorFontSize: 15,
  exportFormat: 'docx'
}

interface Store {
  getSetting(key: string): string | undefined
  setSetting(key: string, value: string): void
}

const KEY = 'app_settings'

const isTheme = (v: unknown): v is Theme => THEMES.includes(v as Theme)
const isFont = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= MIN_FONT && v <= MAX_FONT

export function loadAppSettings(store: Store): AppSettings {
  let o: Record<string, unknown> = {}
  try {
    const parsed: unknown = JSON.parse(store.getSetting(KEY) ?? '{}')
    if (parsed && typeof parsed === 'object') o = parsed as Record<string, unknown>
  } catch {
    // a damaged value falls back to the defaults
  }
  return {
    theme: isTheme(o.theme) ? o.theme : DEFAULT_APP_SETTINGS.theme,
    editorFontSize: isFont(o.editorFontSize)
      ? o.editorFontSize
      : DEFAULT_APP_SETTINGS.editorFontSize,
    exportFormat: isExportFormat(o.exportFormat)
      ? o.exportFormat
      : DEFAULT_APP_SETTINGS.exportFormat
  }
}

/** Applies the valid fields of a change from the page and saves the result. */
export function saveAppSettings(store: Store, patch: unknown): AppSettings {
  const cur = loadAppSettings(store)
  const o = typeof patch === 'object' && patch !== null ? (patch as Record<string, unknown>) : {}
  const next: AppSettings = {
    theme: isTheme(o.theme) ? o.theme : cur.theme,
    editorFontSize: isFont(o.editorFontSize) ? o.editorFontSize : cur.editorFontSize,
    exportFormat: isExportFormat(o.exportFormat) ? o.exportFormat : cur.exportFormat
  }
  store.setSetting(KEY, JSON.stringify(next))
  return next
}
