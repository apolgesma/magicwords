import { useMemo } from 'react'
import { createRng, generateOne, parse } from '../../core/spintax'
import { plainWithMap, type PlainText } from '../../core/spintax/plain'
import {
  analyzeKeywords,
  keywordSurvival,
  type KeywordStat,
  type KeywordSurvival
} from '../../core/seo/keywords'
import { runGeoCheck } from '../../core/seo/geoCheck'
import { runSeoCheck } from '../../core/seo/seoCheck'
import { extractFaq, type FaqPair } from '../../core/seo/schema'
import type { CheckReport, KeywordInput, PageMeta } from '../../core/seo/types'
import { parseStructure, readableText } from '../../core/text/markdown'
import { readability, wordList, type Readability } from '../../core/text/readability'
import type { CheckMode } from '../components/KeywordsPanel'

export type SideTab = 'synonyms' | 'keywords' | 'seo' | 'geo' | 'quality'

export interface Checks {
  /** the text that was analysed (the original wording, or a random version) */
  plain: string
  /** maps positions in `plain` back to the editor text; null for a sample version */
  map: PlainText | null
  /** the readable text (no Markdown marks): what the paid checks send */
  readable: string
  words: number
  readability: Readability | null
  stats: KeywordStat[]
  survival: KeywordSurvival[]
  hasSpins: boolean
  seo: CheckReport | null
  geo: CheckReport | null
  faq: FaqPair[]
}

interface Input {
  tab: SideTab
  /** the editor text, spintax included */
  text: string
  keywords: KeywordInput
  meta: PageMeta
  mode: CheckMode
  sampleSeed: number
}

/**
 * Runs the keyword, SEO and AI-search checks. Only the analysis the open tab needs is run,
 * so typing stays fast while the Synonyms tab is showing.
 */
export function useChecks({ tab, text, keywords, meta, mode, sampleSeed }: Input): Checks | null {
  const active = tab !== 'synonyms'

  const source = useMemo(() => {
    if (!active) return null
    if (mode === 'original') {
      const p = plainWithMap(text)
      return { plain: p.text, map: p }
    }
    return { plain: generateOne(parse(text).nodes, createRng(sampleSeed)), map: null }
  }, [active, text, mode, sampleSeed])

  const readable = useMemo(
    () => (source ? readableText(parseStructure(source.plain)) : ''),
    [source]
  )
  const words = useMemo(() => wordList(readable).length, [readable])
  const read = useMemo(
    () => (tab === 'quality' && source ? readability(readable) : null),
    [tab, source, readable]
  )
  const stats = useMemo(
    () => (source ? analyzeKeywords(source.plain, keywords, meta) : []),
    [source, keywords, meta]
  )
  const hasSpins = useMemo(() => active && /\{[^{}]*\|[^{}]*\}/.test(text), [active, text])
  const survival = useMemo(
    () =>
      tab === 'keywords' && hasSpins
        ? keywordSurvival(text, [keywords.main, ...keywords.secondary])
        : [],
    [tab, hasSpins, text, keywords]
  )
  const seo = useMemo(
    () =>
      (tab === 'seo' || tab === 'quality') && source
        ? runSeoCheck(source.plain, { keywords, meta })
        : null,
    [tab, source, keywords, meta]
  )
  const geo = useMemo(
    () =>
      (tab === 'geo' || tab === 'quality') && source
        ? runGeoCheck(source.plain, { keywords, meta })
        : null,
    [tab, source, keywords, meta]
  )
  const faq = useMemo(
    () => (tab === 'geo' && source ? extractFaq(parseStructure(source.plain)).pairs : []),
    [tab, source]
  )

  if (!source) return null
  return {
    plain: source.plain,
    map: source.map,
    readable,
    words,
    readability: read,
    stats,
    survival,
    hasSpins,
    seo,
    geo,
    faq
  }
}
