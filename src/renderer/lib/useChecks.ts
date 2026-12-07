import { useMemo } from 'react'
import { analyzeKeywords, type KeywordStat } from '../../core/seo/keywords'
import { runGeoCheck } from '../../core/seo/geoCheck'
import { runSeoCheck } from '../../core/seo/seoCheck'
import { extractFaq, type FaqPair } from '../../core/seo/schema'
import type { CheckReport, KeywordInput, PageMeta } from '../../core/seo/types'
import { parseStructure, readableText } from '../../core/text/markdown'
import { readability, wordList, type Readability } from '../../core/text/readability'

export type SideTab = 'synonyms' | 'keywords' | 'seo' | 'geo' | 'quality'

export interface Checks {
  /** the text that was analysed: the editor text, so check ranges are editor positions */
  plain: string
  /** the readable text (no Markdown marks): what the paid checks send */
  readable: string
  words: number
  readability: Readability | null
  stats: KeywordStat[]
  seo: CheckReport | null
  geo: CheckReport | null
  faq: FaqPair[]
}

interface Input {
  tab: SideTab
  /** the editor text */
  text: string
  keywords: KeywordInput
  meta: PageMeta
}

/**
 * Runs the keyword, SEO and AI-search checks. Only the analysis the open tab needs is run,
 * so typing stays fast while the Synonyms tab is showing.
 */
export function useChecks({ tab, text, keywords, meta }: Input): Checks | null {
  const active = tab !== 'synonyms'

  const source = useMemo(() => {
    if (!active) return null
    return { plain: text }
  }, [active, text])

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
    readable,
    words,
    readability: read,
    stats,
    seo,
    geo,
    faq
  }
}
