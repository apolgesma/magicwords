import { assembleArticle, fixSectionHeading, stripLeadingHeading } from '../../core/ai/assemble'
import { chunkText } from '../../core/ai/chunk'
import { sectionsForWords } from '../../core/ai/estimate'
import { formatSections } from '../../core/formats'
import { checkEdit } from '../../core/ai/guards'
import {
  AiParseError,
  extractTagged,
  parseImagePrompt,
  parseMeta,
  parseOutline,
  parsePhrases,
  parseResearch,
  parseReview,
  parseSpinItems,
  parseSynonyms,
  parseTitles,
  type FaqEntry,
  type ImagePromptResult,
  type MetaResult,
  type OutlineSection,
  type PhraseIdea,
  type ResearchResult,
  type ReviewResult
} from '../../core/ai/parse'
import {
  cleanDraft,
  draftPrompt,
  editPrompt,
  imagePromptPrompt,
  metaPrompt,
  outlinePrompt,
  phrasesPrompt,
  pingPrompt,
  researchPrompt,
  reviewPrompt,
  spinPrompt,
  synonymsPrompt,
  titlesPrompt,
  type Brief,
  type DraftPart,
  type EditAction,
  type PromptSpec,
  type SpinStrength
} from '../../core/ai/prompts'
import { mergePlans, planSpins, type SpinPlan } from '../../core/ai/spinPlan'
import { stripSpins } from '../../core/spintax/convert'
import { containsPhrase } from '../../core/spintax/phrases'
import type { AiRunner, RunOptions, RunResult } from './client'
import { AiError, isAiError } from './errors'

/** What every task reports besides its result: what it cost. */
export interface Costed {
  costUsd: number
}

class Spend {
  total = 0
  add(r: RunResult): void {
    this.total += r.costUsd
  }
}

export interface TaskOptions extends RunOptions {
  protectedPhrases?: string[]
}

/**
 * Asks, reads the answer, and if the answer cannot be read asks once more, telling the model
 * what was wrong. Both attempts are paid for, and both are counted.
 */
async function runParsed<T>(
  runner: AiRunner,
  spec: PromptSpec,
  parser: (text: string) => T,
  opts: RunOptions,
  spend: Spend
): Promise<T> {
  let r = await runner.run(spec, opts)
  spend.add(r)
  try {
    return parser(r.text)
  } catch (e) {
    if (!(e instanceof AiParseError)) throw e
    const retry: PromptSpec = {
      ...spec,
      user: `${spec.user}\n\n(Your previous reply could not be used: ${e.message} Reply again with valid JSON only, in exactly the format requested.)`
    }
    r = await runner.run(retry, opts)
    spend.add(r)
    try {
      return parser(r.text)
    } catch {
      throw new AiError(
        'bad-reply',
        "The AI's answer could not be understood, even after a second try. Please try again.",
        true
      )
    }
  }
}

export interface EditResult extends Costed {
  /** the text that was sent (spins in the selection are flattened to their first option) */
  original: string
  result: string
  warnings: string[]
}

export interface SpinResult extends Costed {
  plan: SpinPlan
  chunks: number
  /** pieces of the article for which no usable suggestions came back */
  failedChunks: number
}

export interface GeneratedArticle extends Costed {
  title: string
  markdown: string
  metaTitle: string
  metaDescription: string
  faq: FaqEntry[]
  words: number
  warnings: string[]
}

export class AiTasks {
  constructor(private readonly runner: AiRunner) {}

  /** Cheap check that the key and the connection work. */
  async testConnection(opts: RunOptions = {}): Promise<{ model: string } & Costed> {
    const r = await this.runner.run(pingPrompt(), opts)
    return { model: r.model, costUsd: r.costUsd }
  }

  async contextualSynonyms(
    input: { sentence: string; word: string; count?: number },
    opts: TaskOptions = {}
  ): Promise<{ synonyms: string[] } & Costed> {
    const spend = new Spend()
    const list = await runParsed(
      this.runner,
      synonymsPrompt({ ...input, protectedPhrases: opts.protectedPhrases }),
      parseSynonyms,
      opts,
      spend
    )
    const original = input.word.trim().toLowerCase()
    return { synonyms: list.filter((s) => s.toLowerCase() !== original), costUsd: spend.total }
  }

  /**
   * Rewrite a selection. The result is checked before it is returned: protected words must
   * survive, and the text must really change. If it fails the check, one more try is made with
   * the problem spelled out.
   */
  async editSelection(
    input: { text: string; action: EditAction; tone?: string },
    opts: TaskOptions = {}
  ): Promise<EditResult> {
    const spend = new Spend()
    const protectedPhrases = opts.protectedPhrases ?? []
    const original = stripSpins(input.text, 'first')
    const spec = editPrompt({
      text: original,
      action: input.action,
      tone: input.tone,
      protectedPhrases
    })

    let r = await this.runner.run(spec, opts)
    spend.add(r)
    let result = extractTagged(r.text, 'result')
    let check = checkEdit(original, result, input.action, protectedPhrases)
    if (check.problems.length > 0) {
      const retry: PromptSpec = {
        ...spec,
        user: `${spec.user}\n\n(Your previous answer was rejected: ${check.problems.join(' ')} Try again and fix that.)`
      }
      r = await this.runner.run(retry, opts)
      spend.add(r)
      result = extractTagged(r.text, 'result')
      check = checkEdit(original, result, input.action, protectedPhrases)
      if (check.problems.length > 0) {
        throw new AiError(
          'bad-reply',
          `The AI's rewrite could not be used: ${check.problems.join(' ')} Try again.`,
          true
        )
      }
    }
    return { original, result, warnings: check.warnings, costUsd: spend.total }
  }

  /**
   * Suggest spins for a whole text. Long texts are sent in pieces. Nothing is changed here:
   * the result is a plan that the user reviews and applies.
   */
  async spinText(
    input: { text: string; strength: SpinStrength },
    opts: TaskOptions & { onProgress?: (done: number, total: number) => void } = {}
  ): Promise<SpinResult> {
    const spend = new Spend()
    const protectedPhrases = opts.protectedPhrases ?? []
    const chunks = chunkText(input.text, 900)
    const plans: SpinPlan[] = []
    let failedChunks = 0
    for (const [i, c] of chunks.entries()) {
      opts.onProgress?.(i, chunks.length)
      try {
        const items = await runParsed(
          this.runner,
          spinPrompt({ text: c.text, strength: input.strength, protectedPhrases }),
          parseSpinItems,
          opts,
          spend
        )
        plans.push(planSpins(input.text, items, protectedPhrases, { range: [c.from, c.to] }))
      } catch (e) {
        // a reply that could not be read only costs this piece; anything else (key, limit, network) stops the job
        if (isAiError(e) && e.code === 'bad-reply') failedChunks++
        else throw e
      }
    }
    opts.onProgress?.(chunks.length, chunks.length)
    return { plan: mergePlans(plans), chunks: chunks.length, failedChunks, costUsd: spend.total }
  }

  // ---------------------------------------------------------------- the article wizard

  async suggestTitles(
    brief: Brief,
    opts: TaskOptions = {}
  ): Promise<{ titles: string[] } & Costed> {
    const spend = new Spend()
    const titles = await runParsed(this.runner, titlesPrompt(brief), parseTitles, opts, spend)
    return { titles: titles.slice(0, 5), costUsd: spend.total }
  }

  async proposeOutline(
    brief: Brief,
    title: string,
    sections: number,
    opts: TaskOptions = {}
  ): Promise<{ outline: OutlineSection[] } & Costed> {
    const spend = new Spend()
    const outline = await runParsed(
      this.runner,
      outlinePrompt(brief, title, sections),
      parseOutline,
      opts,
      spend
    )
    return { outline, costUsd: spend.total }
  }

  /** Write one part of the article. `written` is everything before it. */
  async draftPart(
    input: {
      brief: Brief
      title: string
      outline: OutlineSection[]
      part: DraftPart
      written: string
    },
    opts: TaskOptions = {}
  ): Promise<{ text: string } & Costed> {
    const r = await this.runner.run(
      draftPrompt({ ...input, protectedPhrases: opts.protectedPhrases }),
      opts
    )
    const draft = cleanDraft(r.text)
    const text =
      input.part.kind === 'intro'
        ? stripLeadingHeading(draft)
        : fixSectionHeading(draft, input.outline[input.part.index]?.heading ?? '')
    if (!text.trim())
      throw new AiError('bad-reply', 'The AI returned an empty section. Try again.', true)
    return { text, costUsd: r.costUsd }
  }

  async writeMeta(
    input: { title: string; keyword: string; article: string },
    opts: TaskOptions = {}
  ): Promise<MetaResult & Costed> {
    const spend = new Spend()
    const meta = await runParsed(this.runner, metaPrompt(input), parseMeta, opts, spend)
    return { ...meta, costUsd: spend.total }
  }

  // ------------------------------------------------------------ research and review

  async researchKeywords(
    input: { seed: string; audience?: string; existing?: string[] },
    opts: TaskOptions = {}
  ): Promise<ResearchResult & Costed> {
    const spend = new Spend()
    const r = await runParsed(this.runner, researchPrompt(input), parseResearch, opts, spend)
    return { ...r, costUsd: spend.total }
  }

  async generatePhrases(
    input: { topic?: string; count: number; existing?: string[] },
    opts: TaskOptions = {}
  ): Promise<{ phrases: PhraseIdea[] } & Costed> {
    const spend = new Spend()
    const phrases = await runParsed(this.runner, phrasesPrompt(input), parsePhrases, opts, spend)
    return { phrases, costUsd: spend.total }
  }

  /** what picture would suit a passage: a description to make one, search words and alt text */
  async imagePrompt(
    input: { passage: string; title?: string; keyword?: string },
    opts: TaskOptions = {}
  ): Promise<ImagePromptResult & Costed> {
    const spend = new Spend()
    const r = await runParsed(this.runner, imagePromptPrompt(input), parseImagePrompt, opts, spend)
    return { ...r, costUsd: spend.total }
  }

  async reviewForAiSearch(
    input: { article: string; keyword?: string },
    opts: TaskOptions = {}
  ): Promise<ReviewResult & Costed> {
    const spend = new Spend()
    const r = await runParsed(this.runner, reviewPrompt(input), parseReview, opts, spend)
    return { ...r, costUsd: spend.total }
  }

  // ---------------------------------------------------------------- a whole article

  /**
   * Keyword in, finished article out: title, outline, every section, meta details and FAQ.
   * The wizard does these steps one at a time so the user can steer; the bulk generator calls
   * this to do them all.
   */
  async generateArticle(
    input: { brief: Brief; title?: string; onStep?: (label: string) => void },
    opts: TaskOptions = {}
  ): Promise<GeneratedArticle> {
    const spend = new Spend()
    const add = (c: Costed): void => void (spend.total += c.costUsd)
    const { brief } = input
    const step = input.onStep ?? (() => {})

    let title = input.title?.trim()
    if (!title) {
      step('Choosing a title')
      const t = await this.suggestTitles(brief, opts)
      add(t)
      title = t.titles.find((x) => x.length <= 65) ?? t.titles[0] ?? brief.keyword
    }

    step('Planning the outline')
    const o = await this.proposeOutline(
      brief,
      title,
      formatSections(brief.format, sectionsForWords(brief.words)),
      opts
    )
    add(o)

    step('Writing the introduction')
    const intro = await this.draftPart(
      { brief, title, outline: o.outline, part: { kind: 'intro' }, written: '' },
      opts
    )
    add(intro)
    const sections: string[] = []
    for (const [i] of o.outline.entries()) {
      step(`Writing section ${i + 1} of ${o.outline.length}`)
      const written = [intro.text, ...sections].join('\n\n')
      const s = await this.draftPart(
        { brief, title, outline: o.outline, part: { kind: 'section', index: i }, written },
        opts
      )
      add(s)
      sections.push(s.text)
    }

    step('Writing the details and FAQ')
    const body = assembleArticle({ title, intro: intro.text, sections, faq: [] })
    const meta = await this.writeMeta({ title, keyword: brief.keyword, article: body }, opts)
    add(meta)

    const markdown = assembleArticle({ title, intro: intro.text, sections, faq: meta.faq })
    const warnings: string[] = []
    const lost = (opts.protectedPhrases ?? []).filter(
      (p) => p.trim() && !containsPhrase(markdown, p)
    )
    if (lost.length > 0) warnings.push(`The article does not mention: ${lost.join(', ')}.`)

    return {
      title,
      markdown,
      metaTitle: meta.metaTitle,
      metaDescription: meta.metaDescription,
      faq: meta.faq,
      words: markdown.split(/\s+/).filter(Boolean).length,
      warnings,
      costUsd: spend.total
    }
  }
}
