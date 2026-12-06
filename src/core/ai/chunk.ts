import { sentenceRanges, wordList } from '../text/readability'

export interface Chunk {
  /** [from, to) in the text */
  from: number
  to: number
  text: string
}

/**
 * Cut a long article into pieces that fit one request comfortably, at paragraph breaks (and,
 * for a very long paragraph, at sentence ends). Pieces never overlap and together cover every
 * word, so suggestions made for each piece can be placed back by adding `from`.
 */
export function chunkText(text: string, maxWords = 1200): Chunk[] {
  const chunks: Chunk[] = []
  let start = 0
  let words = 0
  let cursor = 0

  const flush = (end: number): void => {
    if (end > start && text.slice(start, end).trim())
      chunks.push({ from: start, to: end, text: text.slice(start, end) })
    start = end
    words = 0
  }

  const paragraphs = [...text.matchAll(/[^\n]+(?:\n(?!\n)[^\n]*)*/g)]
  for (const p of paragraphs) {
    const from = p.index as number
    const to = from + p[0].length
    const n = wordList(p[0]).length
    cursor = to
    if (n > maxWords) {
      // one huge paragraph: split it at sentence ends
      if (words > 0) flush(from)
      let pieceStart = from
      let pieceWords = 0
      for (const s of sentenceRanges(p[0])) {
        const sw = wordList(s.text).length
        if (pieceWords + sw > maxWords && pieceWords > 0) {
          start = pieceStart
          flush(from + s.from)
          pieceStart = from + s.from
          pieceWords = 0
        }
        pieceWords += sw
      }
      start = pieceStart
      words = pieceWords
      continue
    }
    if (words + n > maxWords && words > 0) flush(from)
    words += n
  }
  flush(Math.max(cursor, text.length))
  return chunks
}
