const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** A name that is safe on Windows, macOS and Linux. Never contains a path separator. */
export function sanitizeFileName(name: string, maxLength = 120): string {
  // eslint-disable-next-line no-control-regex
  let s = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/\s+/g, ' ')
  s = s.replace(/^[\s.]+|[\s.]+$/g, '') // no leading/trailing dots or spaces (Windows)
  const dot = s.lastIndexOf('.')
  const stem = dot > 0 ? s.slice(0, dot) : s
  const ext = dot > 0 ? s.slice(dot) : ''
  let safeStem = stem.slice(0, Math.max(1, maxLength - ext.length)).replace(/[\s.]+$/g, '')
  if (!safeStem) safeStem = 'article'
  if (RESERVED.test(safeStem)) safeStem = `_${safeStem}`
  return safeStem + ext.slice(0, 16)
}

export interface FileNameVars {
  title: string
  /** 1-based number of this file */
  n: number
  /** how many files will be written (sets the zero padding) */
  total: number
  date?: string
}

/**
 * Pattern tokens: {title}, {n} (zero padded), {date}. A pattern without {n} gets "-{n}" added
 * when more than one file is written, so files never collide. A missing extension becomes .txt.
 */
export function buildFileName(pattern: string, v: FileNameVars): string {
  let p = pattern.trim() || '{title}-{n}.txt'
  if (v.total > 1 && !p.includes('{n}')) {
    const dot = p.lastIndexOf('.')
    p = dot > 0 ? `${p.slice(0, dot)}-{n}${p.slice(dot)}` : `${p}-{n}`
  }
  if (!/\.[a-z0-9]{1,5}$/i.test(p)) p += '.txt'
  const width = String(Math.max(v.total, 1)).length
  const filled = p
    .replace(/\{title\}/gi, v.title)
    .replace(/\{n\}/gi, String(v.n).padStart(width, '0'))
    .replace(/\{date\}/gi, v.date ?? new Date().toISOString().slice(0, 10))
  return sanitizeFileName(filled)
}
