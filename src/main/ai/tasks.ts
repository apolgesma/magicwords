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
  parseResearch,
  parseReview,
  parseSynonyms,
  parseTitles,
  type FaqEntry,
  type ImagePromptResult,
  type MetaResult,
  type OutlineSection,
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
  pingPrompt,
  researchPrompt,
  reviewPrompt,
  synonymsPrompt,
  titlesPrompt,
  type Brief,
  type DraftPart,
  type EditAction,
  type PromptSpec
} from '../../core/ai/prompts'
import type { RewritePart } from '../../core/ai/rewrite'
import { containsPhrase } from '../../core/text/phrases'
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
  /** the text that was sent */
  original: string
  result: string
  warnings: string[]
}

/** words per part when a whole article is rewritten: small enough to review one at a time */
export const REWRITE_PART_WORDS = 500

export interface ArticleRewriteResult extends Costed {
  parts: RewritePart[]
  /** the job stopped before every part was done (the finished parts are still here) */
  stopped: boolean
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
    input: { text: string; action: EditAction; tone?: string; instructions?: string },
    opts: TaskOptions = {}
  ): Promise<EditResult> {
    const spend = new Spend()
    const protectedPhrases = opts.protectedPhrases ?? []
    const original = input.text
    const spec = editPrompt({
      text: original,
      action: input.action,
      tone: input.tone,
      instructions: input.instructions,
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
   * Rewrite a whole article, part by part (each part is checked like a selection). Nothing is
   * changed here: the writer sees every part before and after and chooses which to keep.
   *
   * A part whose answer cannot be used is marked and skipped. If the job stops for another
   * reason (cancel, spending limit, network) after some parts are done, those parts are
   * returned and the rest are marked; if nothing was done yet, the error is passed on.
   */
  async rewriteArticle(
    input: { text: string; action: EditAction; tone?: string; instructions?: string },
    opts: TaskOptions & { onProgress?: (done: number, total: number) => void } = {}
  ): Promise<ArticleRewriteResult> {
    const chunks = chunkText(input.text, REWRITE_PART_WORDS)
    const parts: RewritePart[] = []
    let costUsd = 0
    let stopped: string | undefined
    for (const [i, c] of chunks.entries()) {
      opts.onProgress?.(i, chunks.length)
      const original = c.text
      if (stopped !== undefined) {
        parts.push({
          from: c.from,
          to: c.to,
          original,
          result: null,
          warnings: [],
          problem: stopped
        })
        continue
      }
      try {
        const r = await this.editSelection(
          {
            text: c.text,
            action: input.action,
            tone: input.tone,
            instructions: input.instructions
          },
          opts
        )
        costUsd += r.costUsd
        parts.push({ from: c.from, to: c.to, original, result: r.result, warnings: r.warnings })
      } catch (e) {
        if (isAiError(e) && e.code === 'bad-reply') {
          parts.push({
            from: c.from,
            to: c.to,
            original,
            result: null,
            warnings: [],
            problem: e.message
          })
          continue
        }
        if (!parts.some((p) => p.result !== null)) throw e
        stopped =
          isAiError(e) && e.code === 'cancelled'
            ? 'Not rewritten: the job was cancelled.'
            : `Not rewritten: ${e instanceof Error ? e.message : String(e)}`
        parts.push({
          from: c.from,
          to: c.to,
          original,
          result: null,
          warnings: [],
          problem: stopped
        })
      }
    }
    opts.onProgress?.(chunks.length, chunks.length)
    if (!parts.some((p) => p.result !== null)) {
      throw new AiError(
        'bad-reply',
        "The AI's rewrite could not be used for any part of the article. Try again.",
        true
      )
    }
    return { parts, stopped: stopped !== undefined, costUsd }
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
    input: { title: string; keyword: string; article: string; instructions?: string },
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
    const meta = await this.writeMeta(
      { title, keyword: brief.keyword, article: body, instructions: brief.instructions },
      opts
    )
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
