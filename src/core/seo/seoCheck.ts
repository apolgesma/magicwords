import { parseStructure, readableText, stripInline, type Structure } from '../text/markdown'
import {
  overusedWords,
  passiveSentences,
  readability,
  sentenceRanges,
  wordList
} from '../text/readability'
import { analyzeKeywords, DENSITY, type KeywordStat } from './keywords'
import { formatChecks } from './formatCheck'
import {
  buildReport,
  EMPTY_META,
  type CheckItem,
  type CheckReport,
  type KeywordInput,
  type PageMeta,
  type TextRange
} from './types'

export const LIMITS = {
  title: { min: 30, max: 60, hardMax: 70 },
  description: { min: 140, max: 160, softMin: 120, softMax: 180 },
  words: { fail: 300, warn: 600 },
  sentenceWords: 30,
  paragraphSentences: 4
} as const

const norm = (s: string): string[] =>
  wordList(s)
    .map((w) => w.toLowerCase())
    .filter((w) => w.length > 2)

/** 0-1 overlap between the words of two texts. */
function overlap(a: string, b: string): number {
  const x = new Set(norm(a))
  const y = new Set(norm(b))
  if (x.size === 0 || y.size === 0) return 0
  let both = 0
  for (const w of x) if (y.has(w)) both++
  return both / Math.min(x.size, y.size)
}

const PLACEHOLDER =
  /(?<!\])\[(?:insert|link|image|img|todo|your|add|name|keyword|url)[^\]\n]*\](?!\()|\blorem ipsum\b|\bTODO\b|\bTBD\b|\bXXX\b/gi

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

export interface SeoOptions {
  keywords?: KeywordInput
  meta?: PageMeta
}

export function runSeoCheck(plain: string, opts: SeoOptions = {}): CheckReport {
  const kw: KeywordInput = opts.keywords ?? { main: '', secondary: [] }
  const meta: PageMeta = opts.meta ?? { ...EMPTY_META }
  const s = parseStructure(plain)
  const readable = readableText(s)
  const words = wordList(readable).length
  const stats = analyzeKeywords(plain, kw, meta)
  const main = stats.find((k) => k.role === 'main')
  const items: CheckItem[] = []
  const add = (i: CheckItem): void => void items.push(i)

  titleChecks(s, meta, main, kw, add)
  descriptionChecks(meta, main, kw, add)
  headingChecks(s, words, add)
  keywordChecks(stats, kw, words, add)
  contentChecks(s, plain, readable, words, kw, add)
  for (const i of formatChecks(s, plain, meta.format ?? '')) add(i)
  return buildReport(items)
}

type Add = (i: CheckItem) => void

function titleChecks(
  s: Structure,
  meta: PageMeta,
  main: KeywordStat | undefined,
  kw: KeywordInput,
  add: Add
): void {
  const h1s = s.headings.filter((h) => h.level === 1)
  const h1 = h1s[0]
  if (!h1) {
    add({
      id: 'title-present',
      label: 'Article has a title',
      status: 'fail',
      weight: 2,
      detail: 'No title (H1) found.',
      fix: 'Start the article with a line such as "# Your title".'
    })
  } else {
    add({
      id: 'title-present',
      label: 'Article has a title',
      status: 'pass',
      weight: 2,
      detail: `"${h1.text}"`,
      at: [{ from: h1.from, to: h1.to }]
    })
  }
  if (h1s.length > 1) {
    add({
      id: 'title-single',
      label: 'Only one H1',
      status: 'warn',
      detail: `${h1s.length} level-1 headings.`,
      fix: 'Keep one "# " title and use "## " for the sections.',
      at: h1s.slice(1).map((h) => ({ from: h.from, to: h.to }))
    })
  } else if (h1) {
    add({ id: 'title-single', label: 'Only one H1', status: 'pass', detail: 'Exactly one H1.' })
  }

  const effective = meta.metaTitle.trim() || h1?.text || ''
  if (effective) {
    const n = effective.length
    const t = LIMITS.title
    const where = meta.metaTitle.trim() ? 'Title tag' : 'Title'
    let status: CheckItem['status'] = 'pass'
    let fix: string | undefined
    if (n > t.hardMax) {
      status = 'fail'
      fix = `Shorten it to ${t.max} characters or fewer so search results do not cut it off.`
    } else if (n > t.max) {
      status = 'warn'
      fix = `Aim for ${t.max} characters or fewer.`
    } else if (n < t.min) {
      status = 'warn'
      fix = `Aim for ${t.min}-${t.max} characters so the title says enough.`
    }
    add({
      id: 'title-length',
      label: 'Title length',
      status,
      weight: 2,
      detail: `${where} is ${plural(n, 'character')} (aim for ${t.min}-${t.max}).`,
      fix
    })
  }

  if (main) {
    const inTitle =
      main.placement.title || (meta.metaTitle ? main.placement.metaTitle === true : false)
    add({
      id: 'title-keyword',
      label: 'Main keyword in the title',
      status: inTitle ? 'pass' : 'warn',
      weight: 2,
      detail: inTitle
        ? `"${main.keyword}" is in the title.`
        : `"${main.keyword}" is not in the title.`,
      fix: inTitle ? undefined : 'Work the main keyword into the title, ideally near the start.'
    })
  } else {
    add({
      id: 'title-keyword',
      label: 'Main keyword in the title',
      status: 'info',
      detail: 'Set a main keyword in the Keywords tab to check this.'
    })
  }

  if (meta.metaTitle.trim() && h1) {
    const o = overlap(meta.metaTitle, h1.text)
    add({
      id: 'h1-matches-title',
      label: 'H1 matches the title tag',
      status: o >= 0.5 ? 'pass' : 'warn',
      detail:
        o >= 0.5
          ? 'The H1 and the title tag say much the same thing.'
          : 'The H1 and the title tag share few words.',
      fix:
        o >= 0.5
          ? undefined
          : 'Keep the H1 and the title tag close in wording so visitors see what they clicked on.'
    })
  }
  void kw
}

function descriptionChecks(
  meta: PageMeta,
  main: KeywordStat | undefined,
  kw: KeywordInput,
  add: Add
): void {
  const d = meta.metaDescription.trim()
  const lim = LIMITS.description
  if (!d) {
    add({
      id: 'meta-description',
      label: 'Meta description',
      status: 'fail',
      weight: 2,
      detail: 'No meta description.',
      fix: `Write a ${lim.min}-${lim.max} character summary in Page details, ideally with a call to action.`
    })
    return
  }
  const n = d.length
  let status: CheckItem['status']
  let fix: string | undefined
  if (n >= lim.min && n <= lim.max) status = 'pass'
  else if ((n >= lim.softMin && n < lim.min) || (n > lim.max && n <= lim.softMax)) {
    status = 'warn'
    fix = `Aim for ${lim.min}-${lim.max} characters.`
  } else {
    status = 'fail'
    fix =
      n < lim.softMin
        ? `Too short. Aim for ${lim.min}-${lim.max} characters.`
        : 'Too long: search results will cut it off.'
  }
  add({
    id: 'meta-description',
    label: 'Meta description length',
    status,
    weight: 2,
    detail: `${plural(n, 'character')} (aim for ${lim.min}-${lim.max}).`,
    fix
  })
  if (main) {
    const has = main.placement.metaDescription === true
    add({
      id: 'meta-keyword',
      label: 'Main keyword in the meta description',
      status: has ? 'pass' : 'warn',
      detail: has ? 'Included.' : `"${main.keyword}" is not in the description.`,
      fix: has ? undefined : 'Mention the main keyword once, naturally.'
    })
  }
  void kw
}

function headingChecks(s: Structure, words: number, add: Add): void {
  const hs = s.headings
  if (hs.length === 0) return
  let problem: TextRange | null = null
  let message = ''
  const first = hs[0] as (typeof hs)[number]
  if (first.level !== 1) {
    problem = { from: first.from, to: first.to }
    message = `The first heading is level ${first.level}, not 1.`
  }
  for (let i = 1; i < hs.length && !problem; i++) {
    const prev = hs[i - 1] as (typeof hs)[number]
    const cur = hs[i] as (typeof hs)[number]
    if (cur.level > prev.level + 1) {
      problem = { from: cur.from, to: cur.to }
      message = `"${cur.text}" jumps from H${prev.level} to H${cur.level}.`
    }
  }
  add({
    id: 'heading-order',
    label: 'Headings are in order',
    status: problem ? 'fail' : 'pass',
    detail: problem ? message : 'No skipped heading levels.',
    fix: problem ? 'Do not skip levels: an H2 follows the H1, an H3 follows an H2.' : undefined,
    at: problem ? [problem] : undefined
  })

  const subs = hs.filter((h) => h.level === 2).length
  const wanted = words >= 300 ? Math.max(2, Math.floor(words / 300)) : 0
  if (wanted > 0) {
    add({
      id: 'subheadings',
      label: 'Enough subheadings',
      status: subs >= wanted ? 'pass' : subs === 0 ? 'fail' : 'warn',
      detail: `${plural(subs, 'H2 heading')} for ${words.toLocaleString()} words (about ${wanted} suggested).`,
      fix:
        subs >= wanted ? undefined : 'Break the text up with a "## " heading about every 300 words.'
    })
  }
}

function keywordChecks(stats: KeywordStat[], kw: KeywordInput, words: number, add: Add): void {
  const main = stats.find((k) => k.role === 'main')
  const noMain = (id: string, label: string): void =>
    add({
      id,
      label,
      status: 'info',
      detail: 'Set a main keyword in the Keywords tab to check this.'
    })

  if (!main) {
    noMain('kw-intro', 'Main keyword in the first 100 words')
    noMain('kw-headings', 'Main keyword in a subheading')
    noMain('kw-density', 'Main keyword density')
  } else {
    const intro = main.placement.first100Words
    add({
      id: 'kw-intro',
      label: 'Main keyword in the first 100 words',
      status: intro ? 'pass' : 'warn',
      detail: intro
        ? 'Found in the opening.'
        : `"${main.keyword}" does not appear in the first 100 words.`,
      fix: intro
        ? undefined
        : 'Say what the article is about, with the keyword, in the opening paragraph.'
    })
    if (words >= 150) {
      const inH = main.placement.headings > 0
      add({
        id: 'kw-headings',
        label: 'Main keyword in a subheading',
        status: inH ? 'pass' : 'warn',
        detail: inH
          ? `In ${plural(main.placement.headings, 'subheading')}.`
          : 'Not in any H2-H6 heading.',
        fix: inH
          ? undefined
          : 'Use the keyword, or a close variation, in at least one "## " heading.'
      })
    }
    const status =
      main.status === 'ok'
        ? 'pass'
        : main.status === 'high'
          ? main.density >= DENSITY.stuffing
            ? 'fail'
            : 'warn'
          : main.status === 'missing'
            ? 'fail'
            : 'warn'
    add({
      id: 'kw-density',
      label: 'Main keyword density',
      status,
      weight: 2,
      detail: `"${main.keyword}": ${main.message}`,
      fix:
        status === 'pass'
          ? undefined
          : main.status === 'high'
            ? 'Replace some uses with synonyms or related phrases.'
            : 'Use the keyword where it fits naturally.',
      at:
        status === 'pass'
          ? undefined
          : main.ranges.slice(0, 20).map((r) => ({ from: r.from, to: r.to }))
    })
  }

  const secondary = stats.filter((k) => k.role === 'secondary')
  if (kw.secondary.filter((k) => k.trim()).length === 0) {
    add({
      id: 'kw-secondary',
      label: 'Secondary keywords used',
      status: 'info',
      detail: 'No secondary keywords set.'
    })
  } else {
    const missing = secondary.filter((k) => k.count === 0)
    add({
      id: 'kw-secondary',
      label: 'Secondary keywords used',
      status: missing.length === 0 ? 'pass' : missing.length === secondary.length ? 'fail' : 'warn',
      detail:
        missing.length === 0
          ? `All ${secondary.length} are used.`
          : `Missing: ${missing.map((k) => `"${k.keyword}"`).join(', ')}.`,
      fix: missing.length === 0 ? undefined : 'Work each one in at least once, where it fits.'
    })
  }
}

function contentChecks(
  s: Structure,
  plain: string,
  readable: string,
  words: number,
  kw: KeywordInput,
  add: Add
): void {
  const L = LIMITS.words
  add({
    id: 'length',
    label: 'Article length',
    status: words < L.fail ? 'fail' : words < L.warn ? 'warn' : 'pass',
    weight: 2,
    detail: `${words.toLocaleString()} words.`,
    fix:
      words >= L.warn
        ? undefined
        : `Longer articles tend to cover a topic more fully; ${L.warn}+ words is a common minimum. Short is fine if it fully answers the question.`
  })

  const sentences = sentenceRanges(plain).filter(
    (r) => !/^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|\|)/.test(plain.slice(r.from, r.to))
  )
  const r = readability(readable)
  if (r.words >= 50) {
    add({
      id: 'readability',
      label: 'Easy to read',
      status: r.ease >= 60 ? 'pass' : r.ease >= 40 ? 'warn' : 'fail',
      detail: `Reading ease ${r.ease} (${r.label}), about grade ${r.grade}.`,
      fix: r.ease >= 60 ? undefined : 'Use shorter sentences and simpler words.'
    })
  }

  const longSentences = sentences.filter(
    (x) => wordList(stripInline(x.text)).length > LIMITS.sentenceWords
  )
  if (sentences.length >= 5) {
    const share = longSentences.length / sentences.length
    add({
      id: 'sentence-length',
      label: 'Sentence length',
      status: share <= 0.1 ? 'pass' : share <= 0.2 ? 'warn' : 'fail',
      detail: `Average ${r.avgSentenceLength} words; ${plural(longSentences.length, 'sentence')} over ${LIMITS.sentenceWords} words (${Math.round(share * 100)}%).`,
      fix: share <= 0.1 ? undefined : 'Split the long sentences in two.',
      at:
        share <= 0.1
          ? undefined
          : longSentences.slice(0, 20).map((x) => ({ from: x.from, to: x.to }))
    })
  }

  const longParas = s.paragraphs.filter(
    (p) => sentenceRanges(p.text).length > LIMITS.paragraphSentences
  )
  if (s.paragraphs.length >= 3) {
    const share = longParas.length / s.paragraphs.length
    add({
      id: 'paragraph-length',
      label: 'Short paragraphs',
      status: share <= 0.2 ? 'pass' : share <= 0.4 ? 'warn' : 'fail',
      detail: `${plural(longParas.length, 'paragraph')} of ${s.paragraphs.length} have more than ${LIMITS.paragraphSentences} sentences.`,
      fix:
        share <= 0.2
          ? undefined
          : 'Keep paragraphs to 2-4 sentences: they are easier to read on a phone.',
      at: share <= 0.2 ? undefined : longParas.slice(0, 20).map((p) => ({ from: p.from, to: p.to }))
    })
  }

  if (sentences.length >= 5) {
    const passive = passiveSentences(sentences)
    const share = passive.length / sentences.length
    add({
      id: 'passive',
      label: 'Active voice',
      status: share <= 0.2 ? 'pass' : share <= 0.3 ? 'warn' : 'fail',
      detail: `${plural(passive.length, 'sentence')} (${Math.round(share * 100)}%) may be passive.`,
      fix:
        share <= 0.2
          ? undefined
          : 'Say who does the action: "We tested it" instead of "It was tested".',
      at: share <= 0.2 ? undefined : passive.slice(0, 20).map((x) => ({ from: x.from, to: x.to }))
    })
  }

  const overused = overusedWords(readable, { keywords: [kw.main, ...kw.secondary] })
  if (words >= 100) {
    add({
      id: 'overused',
      label: 'No overused words',
      status: overused.length === 0 ? 'pass' : 'warn',
      detail:
        overused.length === 0
          ? 'No word stands out as repeated.'
          : overused
              .slice(0, 5)
              .map((w) => `"${w.word}" ${w.count}x (${w.percent}%)`)
              .join(', '),
      fix: overused.length === 0 ? undefined : 'Vary your wording with synonyms.'
    })
  }

  // links and images
  if (words >= 150) {
    add({
      id: 'links',
      label: 'Links',
      status: s.links.length > 0 ? 'pass' : 'warn',
      detail: s.links.length > 0 ? `${plural(s.links.length, 'link')}.` : 'No links.',
      fix:
        s.links.length > 0
          ? undefined
          : 'Add at least one link to another page of yours and one to a trusted source: [anchor text](https://...).'
    })
  }
  const noAlt = s.images.filter((i) => !i.alt)
  if (s.images.length > 0) {
    add({
      id: 'image-alt',
      label: 'Images have alt text',
      status: noAlt.length === 0 ? 'pass' : 'fail',
      detail:
        noAlt.length === 0
          ? `${plural(s.images.length, 'image')}, all described.`
          : `${plural(noAlt.length, 'image')} of ${s.images.length} without alt text.`,
      fix:
        noAlt.length === 0
          ? undefined
          : 'Describe each image in the brackets: ![a red kettle on a stove](kettle.jpg).',
      at: noAlt.map((i) => ({ from: i.from, to: i.from + 2 }))
    })
  } else if (words >= 300) {
    add({
      id: 'image-alt',
      label: 'Images have alt text',
      status: 'info',
      detail: 'No images yet. Add some with a description: ![description](file.jpg).'
    })
  }

  const left = [...plain.matchAll(PLACEHOLDER)]
  add({
    id: 'placeholders',
    label: 'No leftover placeholders',
    status: left.length === 0 ? 'pass' : 'fail',
    detail:
      left.length === 0
        ? 'None found.'
        : `Found: ${left
            .slice(0, 4)
            .map((m) => `"${m[0]}"`)
            .join(', ')}.`,
    fix: left.length === 0 ? undefined : 'Replace or remove them before publishing.',
    at: left.map((m) => ({ from: m.index as number, to: (m.index as number) + m[0].length }))
  })
}
