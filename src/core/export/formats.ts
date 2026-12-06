/** The kinds of file an article can be exported as. */
export const EXPORT_FORMATS = ['docx', 'html', 'md', 'txt', 'spintags'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

export const isExportFormat = (v: unknown): v is ExportFormat =>
  EXPORT_FORMATS.includes(v as ExportFormat)
