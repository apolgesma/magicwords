/**
 * Minimal RTF to plain-text converter: enough for articles written in Word, WordPad or
 * TextEdit. Formatting is dropped; paragraphs, tabs, accents and Unicode are kept.
 */

const SKIP_DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'header',
  'footer',
  'headerl',
  'headerr',
  'footerl',
  'footerr',
  'object',
  'themedata',
  'colorschememapping',
  'datastore',
  'latentstyles',
  'listtable',
  'listoverridetable',
  'rsidtbl',
  'generator',
  'xmlnstbl',
  'fldinst'
])

const SYMBOLS: Record<string, string> = {
  emdash: '—',
  endash: '–',
  lquote: '‘',
  rquote: '’',
  ldblquote: '“',
  rdblquote: '”',
  bullet: '•',
  emspace: ' ',
  enspace: ' '
}

interface GroupState {
  skip: boolean
  /** characters to ignore after a \uN escape */
  uc: number
}

export function rtfToText(rtf: string): string {
  const cp1252 = new TextDecoder('windows-1252')
  const out: string[] = []
  const stack: GroupState[] = []
  let state: GroupState = { skip: false, uc: 1 }
  let ignore = 0 // characters still to drop after \uN
  let i = 0

  while (i < rtf.length) {
    const c = rtf[i] as string
    if (c === '{') {
      stack.push({ ...state })
      i++
    } else if (c === '}') {
      state = stack.pop() ?? state
      i++
    } else if (c === '\\') {
      const next = rtf[i + 1] ?? ''
      if (next === "'") {
        const hex = rtf.slice(i + 2, i + 4)
        i += 4
        if (ignore > 0) ignore--
        else if (!state.skip) out.push(cp1252.decode(new Uint8Array([parseInt(hex, 16) || 63])))
      } else if (/[a-zA-Z]/.test(next)) {
        const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(i, i + 40))
        if (!m) {
          i++
          continue
        }
        i += m[0].length
        const word = m[1] as string
        const param = m[2] === undefined ? undefined : parseInt(m[2], 10)
        if (SKIP_DESTINATIONS.has(word)) state.skip = true
        else if (word === 'uc' && param !== undefined) state.uc = param
        else if (word === 'u' && param !== undefined) {
          if (!state.skip) out.push(String.fromCharCode(param < 0 ? param + 65536 : param))
          ignore = state.uc
        } else if (!state.skip) {
          if (word === 'par' || word === 'line' || word === 'sect') out.push('\n')
          else if (word === 'tab') out.push('\t')
          else if (word in SYMBOLS) out.push(SYMBOLS[word] as string)
        }
      } else if (next === '*') {
        // ignorable destination, e.g. {\*\generator ...}
        state.skip = true
        i += 2
      } else if (next === '~') {
        if (!state.skip) out.push(' ')
        i += 2
      } else if (next === '\n' || next === '\r') {
        if (!state.skip) out.push('\n')
        i += 2
      } else {
        // \\ \{ \} and \- \_
        if (!state.skip && ignore === 0 && '\\{}'.includes(next)) out.push(next)
        else if (ignore > 0) ignore--
        i += 2
      }
    } else {
      i++
      if (c === '\r' || c === '\n') continue // raw line breaks in RTF source are not content
      if (ignore > 0) ignore--
      else if (!state.skip) out.push(c)
    }
  }
  return out
    .join('')
    .replace(/[^\S\n]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
