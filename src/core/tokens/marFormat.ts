import type { Token } from './types'

/**
 * MAR token files are plain text, one token per line:
 *   phrase|alternative 1|alternative 2|...
 */

/** Byte order mark that some editors put at the start of a text file. */
const BOM = 0xfeff

export interface ParsedTokens {
  tokens: Token[]
  /** malformed lines that were ignored (no alternatives); blank lines are not counted */
  skipped: number
  /** phrases that appeared more than once and were merged */
  merged: number
}

export function parseMarTokens(content: string): ParsedTokens {
  const byPhrase = new Map<string, Token>()
  let skipped = 0
  let merged = 0
  for (const rawLine of content.split(/\r?\n/)) {
    const line = (rawLine.charCodeAt(0) === BOM ? rawLine.slice(1) : rawLine).trim()
    if (!line) continue // blank lines are not a problem
    const parts = line
      .split('|')
      .map((p) => p.trim())
      .filter(Boolean)
    const phrase = parts[0]
    if (!phrase || parts.length < 2) {
      skipped++
      continue
    }
    const key = phrase.toLowerCase()
    const existing = byPhrase.get(key)
    const alts = parts.slice(1)
    if (existing) {
      merged++
      mergeAlternatives(existing, alts)
    } else {
      const token: Token = { phrase, alternatives: [] }
      mergeAlternatives(token, alts)
      byPhrase.set(key, token)
    }
  }
  return { tokens: [...byPhrase.values()], skipped, merged }
}

function mergeAlternatives(token: Token, alts: string[]): void {
  const have = new Set([
    token.phrase.toLowerCase(),
    ...token.alternatives.map((a) => a.toLowerCase())
  ])
  for (const a of alts) {
    const k = a.toLowerCase()
    if (!have.has(k)) {
      have.add(k)
      token.alternatives.push(a)
    }
  }
}

export function serializeMarTokens(tokens: Token[]): string {
  return tokens.map((t) => [t.phrase, ...t.alternatives].join('|')).join('\r\n') + '\r\n'
}
