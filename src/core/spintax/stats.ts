import { parse, type Node } from './parse'
import { countVariants } from './generate'
import { stripSpins } from './convert'

export const WORD_RE = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu

export function countWords(text: string): number {
  return text.match(WORD_RE)?.length ?? 0
}

export interface SpinStats {
  /** words in the original text (first option of every spin) */
  words: number
  /** original words that sit inside a spin group */
  spunWords: number
  /** spunWords / words as a percentage, 0-100 */
  rewrittenPercent: number
  spinGroups: number
  maxDepth: number
  variants: bigint
}

export function analyze(src: string): SpinStats {
  const { nodes } = parse(src)
  let groups = 0
  let maxDepth = 0
  let spun = 0

  // `original` is true while walking text that belongs to the original wording
  const walk = (list: Node[], depth: number, inside: boolean, original: boolean): void => {
    for (const n of list) {
      if (n.type === 'text') {
        if (inside && original) spun += countWords(n.value)
      } else {
        groups++
        maxDepth = Math.max(maxDepth, depth + 1)
        n.options.forEach((opt, i) => walk(opt, depth + 1, true, original && i === 0))
      }
    }
  }
  walk(nodes, 0, false, true)

  const words = countWords(stripSpins(src, 'first'))
  return {
    words,
    spunWords: spun,
    rewrittenPercent: words === 0 ? 0 : Math.min(100, Math.round((spun / words) * 1000) / 10),
    spinGroups: groups,
    maxDepth,
    variants: countVariants(nodes)
  }
}
