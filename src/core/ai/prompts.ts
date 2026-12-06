import { FORMATS, type ArticleFormat } from '../formats'
import { estimateTokens } from './estimate'
import type { OutlineSection } from './parse'
import { wordList } from '../text/readability'

/**
 * Everything MagicWords asks Claude to do. Each builder returns a request description; the
 * main process sends it. Every system prompt starts with "TASK: <name>" so requests can be
 * recognised in logs and in tests.
 *
 * Models are asked to return JSON (or text inside <result> tags) rather than use tool calls or
 * forced formats: the replies are validated in parse.ts and anything odd is rejected.
 */

export type Effort = 'low' | 'medium' | 'high'
export type Tier = 'fast' | 'quality'

export interface SystemBlock {
  text: string
  /** mark as a cache breakpoint: worth it for a prefix reused by several requests */
  cache?: boolean
}

export interface PromptSpec {
  task: string
  /** which of the user's two chosen models to use */
  tier: Tier
  system: string | SystemBlock[]
  user: string
  maxTokens: number
  effort: Effort
}

const WRITING_RULES = [
  'Write plain, specific, natural prose in the same language as the input.',
  'Never use filler such as "In today\'s fast-paced world", "In conclusion", "It\'s important to note" or "Whether you\'re a beginner or an expert".',
  'Do not invent facts, statistics, quotes, studies, prices or sources. If you are not certain of a fact, leave it out or say it in general terms.'
].join(' ')

export function protectedRule(protectedPhrases: string[]): string {
  const list = protectedPhrases.map((p) => p.trim()).filter(Boolean)
  if (list.length === 0) return ''
  return `These words and phrases must appear exactly as written, never changed, translated or removed: ${list.map((p) => `"${p}"`).join(', ')}.`
}

// ------------------------------------------------------------------------------ synonyms

export function synonymsPrompt(opts: {
  sentence: string
  word: string
  count?: number
  protectedPhrases?: string[]
}): PromptSpec {
  const n = opts.count ?? 8
  const marked = opts.sentence.includes(opts.word)
    ? opts.sentence.replace(opts.word, `«${opts.word}»`)
    : `${opts.sentence} («${opts.word}»)`
  return {
    task: 'synonyms',
    tier: 'fast',
    system: [
      'TASK: synonyms',
      'You are a careful editor. Suggest replacements for ONE word or phrase, marked with « » in a sentence.',
      'Each replacement must fit the sentence: same part of speech, same tense and number as the marked text is used here, same register, and the same meaning. Never repeat the original. No explanations.',
      `Reply with JSON only: {"synonyms": ["...", "..."]}, best first, at most ${n}.`
    ].join('\n'),
    user: marked,
    maxTokens: 4000,
    effort: 'low'
  }
}

// ----------------------------------------------------------------------------- AI editing

export type EditAction = 'paraphrase' | 'simplify' | 'expand' | 'shorten' | 'tone'

export const EDIT_LABELS: Record<EditAction, string> = {
  paraphrase: 'Paraphrase',
  simplify: 'Simplify',
  expand: 'Expand',
  shorten: 'Shorten',
  tone: 'Change tone'
}

function editInstruction(action: EditAction, tone?: string): string {
  switch (action) {
    case 'paraphrase':
      return 'Rewrite the text in different words and with different sentence structures. Keep every fact and about the same length.'
    case 'simplify':
      return 'Rewrite the text so a 12-year-old could follow it: shorter sentences and everyday words. Keep every fact.'
    case 'expand':
      return 'Expand the text to about one and a half times its length with more detail, an explanation or a concrete example where it helps. Do not add facts that are not implied, and do not pad.'
    case 'shorten':
      return 'Cut the text to about half its length. Keep the key information and drop the filler.'
    case 'tone':
      return `Rewrite the text in a ${tone?.trim() || 'friendly'} tone. Keep every fact and about the same length.`
  }
}

export function editPrompt(opts: {
  text: string
  action: EditAction
  tone?: string
  protectedPhrases?: string[]
}): PromptSpec {
  return {
    task: 'edit',
    tier: 'quality',
    system: [
      'TASK: edit',
      'You edit text for a writer.',
      editInstruction(opts.action, opts.tone),
      'Keep Markdown formatting (headings, lists, links, bold) and the number of paragraphs. Keep names, numbers and quoted text exactly.',
      WRITING_RULES,
      protectedRule(opts.protectedPhrases ?? []),
      'Reply with the rewritten text only, inside <result></result> tags.'
    ]
      .filter(Boolean)
      .join('\n'),
    user: `<text>\n${opts.text}\n</text>`,
    maxTokens: Math.min(32000, estimateTokens(opts.text) * 3 + 4000),
    effort: 'low'
  }
}

// -------------------------------------------------------------------------------- AI spin

export type SpinStrength = 'light' | 'medium' | 'heavy'

export const STRENGTH_LABELS: Record<SpinStrength, string> = {
  light: 'Light: about one spin per two sentences',
  medium: 'Medium: about one spin per sentence',
  heavy: 'Heavy: up to two spins per sentence'
}

const STRENGTH_GUIDE: Record<SpinStrength, string> = {
  light: 'Aim for about one phrase for every two sentences.',
  medium: 'Aim for about one phrase per sentence.',
  heavy: 'Aim for up to two phrases per sentence where the wording allows it.'
}

export function spinPrompt(opts: {
  text: string
  strength: SpinStrength
  protectedPhrases?: string[]
}): PromptSpec {
  return {
    task: 'spin',
    tier: 'quality',
    system: [
      'TASK: spin',
      'You help a writer create variations of an article. Pick phrases from the text and give 2 to 4 alternatives for each, which mean the same and fit the surrounding grammar exactly. ' +
        STRENGTH_GUIDE[opts.strength],
      'Rules:',
      '- "original" must be copied EXACTLY, character for character, from the text: 1 to 8 words from a single sentence.',
      '- Mix single words and short phrases. Avoid proper nouns, numbers, dates, quotations, code, links and headings.',
      '- Alternatives must be natural, in the same tense and number, and must not change any fact.',
      '- Never pick overlapping phrases, and never pick the same phrase twice.',
      protectedRule(opts.protectedPhrases ?? []),
      'Reply with JSON only: {"spins":[{"original":"...","alternatives":["...","..."]}]}'
    ]
      .filter(Boolean)
      .join('\n'),
    user: `<text>\n${opts.text}\n</text>`,
    maxTokens: Math.min(32000, 4000 + wordList(opts.text).length * 4),
    effort: 'low'
  }
}

// ----------------------------------------------------------------- the article wizard

export interface Brief {
  keyword: string
  secondary: string[]
  audience: string
  tone: string
  /** target length in words */
  words: number
  /** the article's format; none = a general article */
  format?: ArticleFormat
}

/** The format's rule for one part of the article, as a prompt line ('' when there is no format). */
function formatRule(b: Brief, part: 'title' | 'outline' | 'intro'): string {
  if (!b.format) return ''
  const f = FORMATS[b.format]
  return `FORMAT (${f.name}): ${f.rules[part]} Where these format rules differ from the general rules above, follow the format rules.`
}

function briefText(b: Brief, title?: string): string {
  return [
    title ? `Title: ${title}` : '',
    `Main keyword: ${b.keyword}`,
    b.secondary.length ? `Secondary keywords: ${b.secondary.join(', ')}` : '',
    `Audience: ${b.audience || 'general readers'}`,
    `Tone: ${b.tone || 'clear and friendly'}`,
    `Target length: about ${b.words} words`,
    b.format ? `Format: ${FORMATS[b.format].name}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

export function titlesPrompt(b: Brief): PromptSpec {
  return {
    task: 'titles',
    tier: 'fast',
    system: [
      'TASK: titles',
      'You write titles for web articles.',
      'Write 5 different titles, each 40 to 60 characters, using the main keyword naturally (near the start when it reads well).',
      b.format
        ? 'Make the 5 titles clearly different from each other. No clickbait, no ALL CAPS, no year unless the keyword has one.'
        : 'Give them different angles: a how-to, a list, a question, a benefit, a comparison. No clickbait, no ALL CAPS, no year unless the keyword has one.',
      formatRule(b, 'title'),
      'Reply with JSON only: {"titles": ["...", "..."]}'
    ]
      .filter(Boolean)
      .join('\n'),
    user: briefText(b),
    maxTokens: 4000,
    effort: 'low'
  }
}

export function outlinePrompt(b: Brief, title: string, sections: number): PromptSpec {
  return {
    task: 'outline',
    tier: 'quality',
    system: [
      'TASK: outline',
      'You plan web articles that answer what readers actually want to know.',
      `Plan exactly ${sections} body sections for the article described by the user. Do NOT include an introduction, an FAQ or a conclusion: those are written separately.`,
      'Order the sections so each builds on the one before. Write each heading so it says what the section answers, and phrase about half of them as the question a reader would ask. Give each section 2 to 5 short points to cover.',
      'Spread the keywords naturally; do not repeat the keyword in every heading.',
      formatRule(b, 'outline'),
      'Reply with JSON only: {"sections":[{"heading":"...","points":["...","..."]}]}'
    ]
      .filter(Boolean)
      .join('\n'),
    user: briefText(b, title),
    maxTokens: 6000,
    effort: 'medium'
  }
}

export type DraftPart = { kind: 'intro' } | { kind: 'section'; index: number }

export function sectionBudget(words: number, sections: number): { intro: number; section: number } {
  const intro = 70
  return { intro, section: Math.max(80, Math.round((words - intro) / Math.max(1, sections))) }
}

/**
 * One request writes one part of the article. The brief and outline go in a cached system block
 * that is identical for every part, so after the first request they are read from the cache
 * (cheaper) when the prefix is long enough for the model to cache it.
 */
export function draftPrompt(opts: {
  brief: Brief
  title: string
  outline: OutlineSection[]
  part: DraftPart
  /** what has been written so far, so the new part continues it without repeating */
  written: string
  protectedPhrases?: string[]
}): PromptSpec {
  const { brief, title, outline, part } = opts
  const budget = sectionBudget(brief.words, outline.length)
  const outlineText = outline
    .map(
      (s, i) =>
        `${i + 1}. ${s.heading}${s.points.length ? '\n' + s.points.map((p) => `   - ${p}`).join('\n') : ''}`
    )
    .join('\n')

  const shared = [
    'TASK: draft',
    'You are an experienced writer producing one web article, one part at a time.',
    WRITING_RULES,
    'Use short paragraphs of 2 to 4 sentences. Use a list when the material is steps or options. Name the subject instead of starting paragraphs with "This" or "It". Use the main keyword where it reads naturally, never forced. Never repeat what earlier parts already said.',
    protectedRule(opts.protectedPhrases ?? []),
    '',
    'THE ARTICLE',
    briefText(brief, title),
    '',
    'OUTLINE (the introduction comes first, then these sections in order)',
    outlineText
  ]
    .filter((l) => l !== undefined)
    .join('\n')

  let instruction: string
  if (part.kind === 'intro') {
    instruction =
      `Write the opening of the article: 2 to 3 sentences (about ${budget.intro} words) that answer the main question of the title directly, naming the topic and using the main keyword. ` +
      'No heading, no greeting, no "in this article". ' +
      (brief.format ? `${FORMATS[brief.format].rules.intro} ` : '') +
      'Reply with the Markdown only.'
  } else {
    const s = outline[part.index]
    instruction =
      `Write section ${part.index + 1} of the outline, about ${budget.section} words. Start with the line "## ${s?.heading ?? ''}" exactly, then the text covering these points: ${(s?.points ?? []).join('; ') || 'what the heading promises'}. ` +
      'Do not add a conclusion or a summary of the whole article. Reply with the Markdown only.'
  }

  const wordsForPart = part.kind === 'intro' ? budget.intro : budget.section
  return {
    task: 'draft',
    tier: 'quality',
    system: [{ text: shared, cache: true }],
    user: `${opts.written.trim() ? `ALREADY WRITTEN:\n${opts.written.trim()}\n\n` : ''}${instruction}`,
    maxTokens: Math.min(16000, 3000 + Math.round(wordsForPart * 3)),
    effort: 'medium'
  }
}

export function metaPrompt(opts: { title: string; keyword: string; article: string }): PromptSpec {
  return {
    task: 'meta',
    tier: 'fast',
    system: [
      'TASK: meta',
      'You write the search-result details for a finished article, using only what the article says.',
      'metaTitle: at most 60 characters, includes the main keyword if it reads naturally.',
      'metaDescription: 140 to 160 characters, a clear summary with a reason to click; includes the main keyword once.',
      'faq: 3 to 5 questions a reader would ask after reading, each with a direct answer of at most 55 words taken from the article. Do not add facts the article does not contain.',
      'Reply with JSON only: {"metaTitle":"...","metaDescription":"...","faq":[{"question":"...","answer":"..."}]}'
    ].join('\n'),
    user: `Main keyword: ${opts.keyword}\nTitle: ${opts.title}\n\nARTICLE\n${opts.article}`,
    maxTokens: 6000,
    effort: 'low'
  }
}

// --------------------------------------------------------------------- keyword research

export function researchPrompt(opts: {
  seed: string
  audience?: string
  existing?: string[]
}): PromptSpec {
  const existing = (opts.existing ?? []).filter(Boolean)
  return {
    task: 'research',
    tier: 'fast',
    system: [
      'TASK: research',
      'You are an SEO researcher. You have NO access to search data, so never give search volumes, difficulty scores or rankings: only ideas.',
      'For the seed keyword, return: groups (4 to 8 topics, each with 4 to 10 specific keywords and its search intent: informational, commercial, transactional or navigational), questions (10 to 15 real questions people ask), related (10 to 20 related terms, entities and subtopics).',
      'Prefer specific long-tail phrases over generic ones. Use the language of the seed.',
      existing.length
        ? `Do not repeat these keywords the user already has: ${existing.join(', ')}.`
        : '',
      'Reply with JSON only: {"groups":[{"topic":"...","intent":"informational","keywords":["..."]}],"questions":["..."],"related":["..."]}'
    ]
      .filter(Boolean)
      .join('\n'),
    user: `Seed keyword: ${opts.seed}${opts.audience ? `\nAudience: ${opts.audience}` : ''}`,
    maxTokens: 8000,
    effort: 'medium'
  }
}

// ---------------------------------------------------------------------- phrase generation

export const PHRASE_COUNTS = [25, 50, 100] as const

/** Phrases with alternatives for My synonyms: each one must fit anywhere the phrase does. */
export function phrasesPrompt(opts: {
  topic?: string
  count: number
  existing?: string[]
}): PromptSpec {
  const existing = (opts.existing ?? []).filter(Boolean).slice(0, 200)
  const topic = opts.topic?.trim()
  return {
    task: 'phrases',
    tier: 'quality',
    system: [
      'TASK: phrases',
      'You build a phrase list for an article-spinning tool. Each entry is a common multi-word phrase (2 to 5 words) that appears in articles, with 2 to 5 alternatives.',
      'Each alternative must be able to replace the phrase in ANY sentence without changing the meaning or breaking the grammar: same part of speech, same tense, same number. If it only works in some sentences, leave it out.',
      'Prefer other multi-word phrases; single words only if they truly fit everywhere. Never repeat the phrase itself, never repeat an alternative.',
      'Skip phrases whose meaning depends on context (for example "set up"). No slang, brand names, proper nouns or invented facts. Use lowercase unless a word is always capitalised.',
      `Give exactly ${opts.count} entries, most useful first, in the language of the topic.`,
      existing.length
        ? `Do not include these phrases the user already has: ${existing.join(', ')}.`
        : '',
      'Reply with JSON only: {"phrases":[{"phrase":"in order to","alternatives":["so as to","to"]}]}'
    ]
      .filter(Boolean)
      .join('\n'),
    user: topic ? `Topic: ${topic}` : 'Topic: general everyday article writing',
    maxTokens: Math.min(32000, 3000 + opts.count * 80),
    effort: 'low'
  }
}

// ------------------------------------------------------------------------ AI-search review

export function reviewPrompt(opts: { article: string; keyword?: string }): PromptSpec {
  return {
    task: 'review',
    tier: 'quality',
    system: [
      'TASK: review',
      'You review articles for how easily an AI answer engine (Google AI Overviews, ChatGPT, Perplexity) could quote them correctly.',
      'Find concrete problems: an opening that does not answer the question directly; paragraphs that only make sense with earlier context ("this", "it", "as mentioned"); claims or statistics without a source; missing definitions; filler; headings that do not say what the section answers; important subtopics that are missing.',
      'For each finding give: excerpt (copied EXACTLY from the article, one sentence or a short paragraph, at most 300 characters), problem, suggestion, and rewrite (replacement text for the excerpt with the same facts and no invented facts; leave it out if rewriting does not help).',
      'At most 10 findings, most valuable first. List up to 6 missing subtopics under gaps. summary is two sentences.',
      'Reply with JSON only: {"summary":"...","findings":[{"excerpt":"...","problem":"...","suggestion":"...","rewrite":"..."}],"gaps":["..."]}'
    ].join('\n'),
    user: `${opts.keyword ? `Main keyword: ${opts.keyword}\n\n` : ''}<article>\n${opts.article}\n</article>`,
    maxTokens: Math.min(32000, 6000 + estimateTokens(opts.article)),
    effort: 'medium'
  }
}

/** A one-line request used to check that a key works. */
export function pingPrompt(): PromptSpec {
  return {
    task: 'ping',
    tier: 'fast',
    system: 'TASK: ping\nReply with the single word: ok',
    user: 'ping',
    maxTokens: 200,
    effort: 'low'
  }
}

/** Remove code fences and a stray "Here is..." line from a drafted part. */
export function cleanDraft(text: string): string {
  return text
    .replace(/^```(?:markdown|md)?\s*\n/i, '')
    .replace(/\n```\s*$/i, '')
    .replace(/^\s*(?:here(?:'s| is)[^\n]*:|sure[,!][^\n]*)\n+/i, '')
    .trim()
}

// ------------------------------------------------------------------------ pictures

/** A description to make a picture from, words to search photo sites with, and alt text. */
export function imagePromptPrompt(opts: {
  passage: string
  title?: string
  keyword?: string
}): PromptSpec {
  return {
    task: 'imageprompt',
    tier: 'fast',
    system: [
      'TASK: imageprompt',
      'You choose a picture to go with a passage of an article.',
      'prompt: a description for an image generator, 40 to 90 words: the subject, the setting, the light, the camera angle and the style (a natural, realistic photograph unless the passage calls for something else). No text, letters, logos, brand names or watermarks in the picture, and no real, named people.',
      'query: 2 to 4 plain words to search a stock photo site with, the most visual subject first.',
      'alt: alt text of at most 125 characters that says what the picture shows, in the language of the passage, without "image of" or "picture of"; include the main keyword only if it fits naturally.',
      'Reply with JSON only: {"prompt":"...","query":"...","alt":"..."}'
    ].join('\n'),
    user: [
      opts.title ? `Article title: ${opts.title}` : '',
      opts.keyword ? `Main keyword: ${opts.keyword}` : '',
      `<passage>\n${opts.passage}\n</passage>`
    ]
      .filter(Boolean)
      .join('\n'),
    maxTokens: 1500,
    effort: 'low'
  }
}
