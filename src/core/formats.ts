/**
 * Article formats: five common shapes of web article. One list drives the starter templates,
 * the rules Claude follows when it writes an article in a format, and the format checks.
 *
 * Starter templates use [placeholders]: type over them, or fill them from a CSV with
 * Create from template (one article per row).
 */

export const ARTICLE_FORMATS = ['howto', 'listicle', 'explainer', 'comparison', 'local'] as const
export type ArticleFormat = (typeof ARTICLE_FORMATS)[number]

export function isArticleFormat(v: unknown): v is ArticleFormat {
  return typeof v === 'string' && (ARTICLE_FORMATS as readonly string[]).includes(v)
}

export interface FormatInfo {
  id: ArticleFormat
  name: string
  /** one line: what it is and when to use it */
  description: string
  /** what to keep fixed and what to spin */
  spinTip: string
  /** placeholders in the starter template, with a label for the fill-in form */
  fields: Array<{ name: string; label: string; example: string }>
  /** the starter article: Markdown with a few {spins} and [placeholders] */
  template: string
  /** rules added to Claude's prompts when an article is written in this format */
  rules: { title: string; outline: string; intro: string; sectionCount?: (n: number) => number }
}

const HOWTO = `# How to [task]

{Want to|Need to|Trying to} [task]? This guide shows you how, step by step. It takes about [time] and you need no special skills.

## What you need

- [item one]
- [item two]
- [item three]

## Step 1: [first step]

Explain the first step in two to four sentences. Say what to do and why it matters.

## Step 2: [second step]

Explain the second step.

## Step 3: [third step]

Explain the third step. {Take your time here|Don't rush this part}: it is where most people go wrong.

## Common mistakes

- Mistake one, and how to avoid it.
- Mistake two, and how to avoid it.

## FAQ

### How long does it take to [task]?

Answer in one or two sentences.

### Do you need special tools to [task]?

Answer in one or two sentences.
`

const LISTICLE = `# [number] {Ways|Tips} to [goal]

{Looking for|Searching for|Want} {simple|easy|practical} ways to [goal]? Here are [number] that work, each explained in a few lines.

## 1. [first tip]

Two or three sentences that stand on their own: what to do, and what it changes.

## 2. [second tip]

Two or three sentences.

## 3. [third tip]

Two or three sentences.

## 4. [fourth tip]

Two or three sentences.

## 5. [fifth tip]

Two or three sentences.

## The bottom line

{In short|To sum up}, one or two sentences on which tip to start with and why.

## FAQ

### What is the {easiest|quickest} way to [goal]?

Answer in one or two sentences.
`

const EXPLAINER = `# What Is [topic]?

[topic] is a [short definition in one sentence]. {It is used|People use it} to [main use].

## How does [topic] work?

Explain how it works in plain words, in two or three short paragraphs.

## [topic] vs [alternative]: what's the difference?

| | [topic] | [alternative] |
| --- | --- | --- |
| Best for | ... | ... |
| Cost | ... | ... |
| Main drawback | ... | ... |

## Is [topic] worth it?

Who it suits, who it doesn't, and why.

## FAQ

### Is [topic] {hard|difficult} to use?

Answer in one or two sentences.

### How much does [topic] cost?

Answer in one or two sentences, with a source for any price.
`

const COMPARISON = `# [product A] vs [product B]: Which Should You Buy?

{Short answer|The quick verdict}: [product A] is better for [use A], and [product B] is better for [use B]. Here is how they compare.

## Quick comparison

| Feature | [product A] | [product B] |
| --- | --- | --- |
| Price | ... | ... |
| Best for | ... | ... |
| Main strength | ... | ... |
| Main weakness | ... | ... |

## [first feature to compare]

How the two compare on this, with facts you have checked.

## [second feature to compare]

How the two compare on this.

## Who should buy which

- Buy [product A] if ...
- Buy [product B] if ...

## FAQ

### Is [product A] better than [product B]?

Answer in one or two sentences.
`

const LOCAL = `# {Fast|Reliable|Friendly} [service] in [city]

Need [service] in [city]? [business] {helps|serves} homes and businesses across [city] and nearby areas. Call [phone] or book online.

## Our [service] services

- [service one]
- [service two]
- [service three]

## Why choose [business]

Two or three sentences with real reasons: experience, guarantees, reviews.

## Prices

Explain how you charge. Give real starting prices where you can.

## Areas we serve

We work in [city] and nearby: [area one], [area two], [area three].

## FAQ

### Do you offer same-day [service] in [city]?

Answer in one or two sentences.

### How do I book?

Call [phone] or use the form on this page.
`

export const FORMATS: Record<ArticleFormat, FormatInfo> = {
  howto: {
    id: 'howto',
    name: 'How-to guide',
    description: 'Step-by-step instructions for one task. Best for "how to …" searches.',
    spinTip:
      'Spin the intro and the explanations. Keep the steps in order and keep amounts, times and settings exact.',
    fields: [
      { name: 'task', label: 'The task', example: 'clean a coffee grinder' },
      { name: 'time', label: 'How long it takes', example: '15 minutes' }
    ],
    template: HOWTO,
    rules: {
      title:
        'The article is a how-to guide: every title starts with "How to" or promises the steps for the task.',
      outline:
        'The article is a how-to guide. The first section is "What you need" (a list of items). Then one section per step, each heading written as "Step N: <action>" in order. The last section is "Common mistakes". Steps must be in the order a reader does them.',
      intro:
        'Say what the reader will be able to do and roughly how long it takes. Do not start the steps yet.',
      sectionCount: (n) => Math.max(4, n)
    }
  },
  listicle: {
    id: 'listicle',
    name: 'List article',
    description: 'A numbered list of tips, ideas or picks. Spins into the most varied versions.',
    spinTip:
      'Each item spins on its own. Write a few extra items and spin which ones appear, e.g. {item A|item B}.',
    fields: [
      { name: 'goal', label: 'The goal', example: 'make better coffee at home' },
      { name: 'number', label: 'How many items', example: '5' }
    ],
    template: LISTICLE,
    rules: {
      title:
        'The article is a numbered list: every title starts with or contains the number of items, e.g. "7 Ways to …".',
      outline:
        'The article is a numbered list. Each section is one item, its heading written as "N. <item>" numbered from 1. The last section is "The bottom line", a short wrap-up that says which item to try first. Each item must stand on its own.',
      intro: 'Say what the list covers and how many items it has.',
      sectionCount: (n) => Math.max(5, n + 1)
    }
  },
  explainer: {
    id: 'explainer',
    name: 'Explainer (What is …?)',
    description:
      'Defines one thing and answers the questions people ask about it. Best for being quoted by AI answers.',
    spinTip: 'Do not spin the definition sentence: keep it exact. Spin the supporting paragraphs.',
    fields: [
      { name: 'topic', label: 'The topic', example: 'a burr grinder' },
      { name: 'alternative', label: 'What it is often compared with', example: 'a blade grinder' }
    ],
    template: EXPLAINER,
    rules: {
      title:
        'The article is an explainer: most titles are a "What is …?" question or a plain definition promise.',
      outline:
        'The article is an explainer. Phrase every heading as a question a reader asks ("How does X work?", "Is X worth it?"). Include one section that compares the topic with its closest alternative, presented as a Markdown table.',
      intro:
        'The first sentence is a one-sentence definition of the topic in the form "<topic> is a …". Then one sentence on why it matters.'
    }
  },
  comparison: {
    id: 'comparison',
    name: 'Comparison or review',
    description: 'Puts two options side by side and gives a verdict. Best for buying decisions.',
    spinTip:
      'Spin the wording only. Never spin specs, prices or the verdict: a spun fact becomes a wrong fact.',
    fields: [
      { name: 'product A', label: 'First option', example: 'Grinder A' },
      { name: 'product B', label: 'Second option', example: 'Grinder B' }
    ],
    template: COMPARISON,
    rules: {
      title:
        'The article compares options: titles use "vs", "or" or "compared" and promise a verdict, e.g. "A vs B: Which Should You Buy?".',
      outline:
        'The article is a comparison. The first section is "Quick comparison", a Markdown table with one row per feature and one column per option. Then one section per feature compared. The last section is "Who should buy which". Only state facts you are sure of; never invent prices or specifications.',
      intro: 'Give the short verdict first: which option suits which reader, in two sentences.',
      sectionCount: (n) => Math.max(4, n)
    }
  },
  local: {
    id: 'local',
    name: 'Local service page',
    description:
      'One service in one town. Fill [city] from a CSV to make a page per town; add real local details to each.',
    spinTip:
      'Spinning alone is not enough: add real local details (areas, travel times, reviews) to each page. Near-identical town pages risk Google’s scaled-content policy.',
    fields: [
      { name: 'service', label: 'The service', example: 'coffee machine repair' },
      { name: 'city', label: 'Town or city', example: 'Leeds' },
      { name: 'business', label: 'Business name', example: 'Bean Fix' },
      { name: 'phone', label: 'Phone number', example: '0113 496 0000' }
    ],
    template: LOCAL,
    rules: {
      title:
        'The article is a local service page: every title names the service and the place, e.g. "Coffee Machine Repair in Leeds".',
      outline:
        'The article is a local service page. Sections, in order: the services offered (a list), why choose the business, prices, and the areas served. Do not invent prices, phone numbers, reviews or guarantees: write "[price]", "[phone]" or "[review]" where the business must fill in a fact.',
      intro:
        'Name the service and the place, say who it is for, and end with how to get in touch or book.',
      sectionCount: () => 4
    }
  }
}

/** How many body sections to plan: the format may need more (a step per heading) or a fixed set. */
export function formatSections(format: ArticleFormat | '' | undefined, base: number): number {
  const f = format ? FORMATS[format].rules.sectionCount : undefined
  return Math.min(14, Math.max(1, f ? f(base) : base))
}

/** The starter article with the filled-in fields; empty fields stay as [placeholders]. */
export function fillFormat(format: ArticleFormat, values: Record<string, string>): string {
  let text = FORMATS[format].template
  for (const f of FORMATS[format].fields) {
    const v = (values[f.name] ?? '').trim()
    if (!v) continue
    // literal replacement: the value may contain $ or other special characters
    text = text.split(`[${f.name}]`).join(v)
  }
  return text
}
