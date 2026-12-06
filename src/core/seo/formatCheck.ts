import { FORMATS, type ArticleFormat } from '../formats'
import type { Heading, Structure } from '../text/markdown'
import type { CheckItem } from './types'

/**
 * Checks that an article has the parts its format needs (see core/formats.ts). They are shown
 * with the SEO checks when the article has a format; a missing part is a warning, not a failure.
 */

const STEP = /^step\s*\d+\b/i
const NUMBERED = /^\d{1,3}[.):]?\s+\S/
const NEEDS =
  /\b(what you(?:'|’)?ll need|what you need|you will need|tools|materials|ingredients|equipment|requirements|before you start)\b/i
const MISTAKES = /\b(mistakes?|pitfalls?|avoid|troubleshoot\w*|problems?)\b/i
const WRAP_UP =
  /\b(bottom line|summary|in short|wrap[- ]?up|final thoughts|verdict|which (?:one|to)\b)/i
const VERDICT =
  /\b(verdict|who should|which (?:should|to|one)|bottom line|winner|our pick|recommend\w*)\b/i
const AREAS = /\b(areas?|locations?|we (?:serve|cover|work)|near(?:by)?|service area|where we)\b/i
const PRICES = /\b(prices?|pricing|costs?|rates?|fees?|quotes?)\b/i
const CONTACT = /\b(call|phone|book|booking|contact|email|get in touch|quote)\b/i
const DEFINITION = /\b(is|are|refers to|means)\s+(?:a|an|the|one|any|when|how|what)\b/i

type Item = Omit<CheckItem, 'id' | 'label'> & { id: string; label: string }

function check(
  format: ArticleFormat,
  key: string,
  label: string,
  ok: boolean,
  passDetail: string,
  failDetail: string,
  fix: string,
  at?: CheckItem['at']
): CheckItem {
  const name = FORMATS[format].name
  const item: Item = {
    id: `format-${key}`,
    label: `${name}: ${label}`,
    status: ok ? 'pass' : 'warn',
    detail: ok ? passDetail : failDetail
  }
  if (!ok) item.fix = fix
  if (at && at.length) item.at = at
  return item
}

const range = (h: Heading): { from: number; to: number } => ({ from: h.from, to: h.to })
const sub = (s: Structure): Heading[] => s.headings.filter((h) => h.level === 2)

function howto(s: Structure, plain: string): CheckItem[] {
  const steps = s.headings.filter((h) => h.level >= 2 && STEP.test(h.text))
  const numberedList = s.lists.some(
    (l) => (l.items?.length ?? 0) >= 3 && /^\s*\d/.test(plain.slice(l.from, l.to))
  )
  const hasSteps = steps.length >= 3 || numberedList
  // "Step 1", "Step 2" … with no gap or repeat
  const nums = steps.map((h) => Number.parseInt(h.text.replace(/^\D+/, ''), 10))
  const inOrder = nums.every((n, i) => n === i + 1)
  return [
    check(
      'howto',
      'steps',
      'numbered steps',
      hasSteps,
      steps.length >= 3 ? `${steps.length} step headings.` : 'The steps are a numbered list.',
      'Fewer than 3 numbered steps.',
      'Give each step its own heading, "## Step 1: …", "## Step 2: …", or use a numbered list.'
    ),
    ...(steps.length >= 2
      ? [
          check(
            'howto',
            'step-order',
            'steps in order',
            inOrder,
            'Steps are numbered 1, 2, 3 … with no gaps.',
            `Step numbers run ${nums.join(', ')}.`,
            'Number the steps 1, 2, 3 … in the order a reader does them.',
            inOrder ? undefined : steps.map(range)
          )
        ]
      : []),
    check(
      'howto',
      'needs',
      'what you need',
      sub(s).some((h) => NEEDS.test(h.text)),
      'Lists what the reader needs first.',
      'No "What you need" section.',
      'Add "## What you need" with a list of tools or items before the first step.'
    ),
    check(
      'howto',
      'mistakes',
      'common mistakes',
      sub(s).some((h) => MISTAKES.test(h.text)),
      'Covers common mistakes.',
      'No section on mistakes or problems.',
      'Add "## Common mistakes": readers search for what goes wrong as often as for the steps.'
    )
  ]
}

function listicle(s: Structure): CheckItem[] {
  const items = sub(s).filter((h) => NUMBERED.test(h.text))
  const nums = items.map((h) => Number.parseInt(h.text, 10))
  const inOrder = nums.every((n, i) => n === i + 1)
  const promised = s.title ? /\b(\d{1,3})\b/.exec(s.title) : null
  const promisedN = promised ? Number.parseInt(promised[1] as string, 10) : null
  const out = [
    check(
      'listicle',
      'items',
      'numbered items',
      items.length >= 3 && inOrder,
      `${items.length} numbered items.`,
      items.length < 3
        ? 'Fewer than 3 numbered item headings.'
        : `Item numbers run ${nums.join(', ')}.`,
      'Give each item a numbered heading: "## 1. …", "## 2. …", in order.',
      items.length >= 3 && !inOrder ? items.map(range) : undefined
    ),
    check(
      'listicle',
      'title-number',
      'number in the title',
      promisedN !== null,
      `The title promises ${promisedN ?? ''} items.`,
      'The title does not say how many items there are.',
      'Put the count in the title, e.g. "7 Ways to …": list titles with a number get more clicks.'
    )
  ]
  if (promisedN !== null && items.length >= 3)
    out.push(
      check(
        'listicle',
        'count',
        'count matches the title',
        promisedN === items.length,
        `The title says ${promisedN} and there are ${items.length} items.`,
        `The title says ${promisedN} but there are ${items.length} numbered items.`,
        'Change the number in the title or add or remove items so they match.'
      )
    )
  out.push(
    check(
      'listicle',
      'wrap-up',
      'wrap-up',
      sub(s).some((h) => WRAP_UP.test(h.text)),
      'Ends with a wrap-up.',
      'No wrap-up after the last item.',
      'Add "## The bottom line": one or two sentences on which item to try first.'
    )
  )
  return out
}

function explainer(s: Structure): CheckItem[] {
  const first = s.paragraphs[0]
  const firstSentence = first ? (first.text.split(/(?<=[.!?])\s/)[0] ?? '') : ''
  const questions = sub(s).filter((h) => h.text.trim().endsWith('?'))
  const all = sub(s).filter((h) => !/\b(faqs?|frequently asked)\b/i.test(h.text))
  return [
    check(
      'explainer',
      'definition-first',
      'definition first',
      DEFINITION.test(firstSentence),
      'The first sentence defines the topic.',
      'The first sentence is not a definition.',
      'Open with one sentence that says what it is: "<topic> is a …". AI answers quote this line.',
      first ? [{ from: first.from, to: first.to }] : undefined
    ),
    check(
      'explainer',
      'question-headings',
      'question headings',
      all.length > 0 && questions.length * 2 >= all.length,
      `${questions.length} of ${all.length} headings are questions.`,
      `Only ${questions.length} of ${all.length} headings are questions.`,
      'Phrase most headings as the question a reader asks: "How does it work?", "Is it worth it?".'
    ),
    check(
      'explainer',
      'comparison',
      'comparison table',
      s.tables.length > 0,
      'Has a comparison table.',
      'No table.',
      'Compare the topic with its closest alternative in a small table: readers and AI answers both use it.'
    )
  ]
}

function comparison(s: Structure): CheckItem[] {
  const firstH2 = sub(s)[0]
  const intro = s.paragraphs.filter((p) => !firstH2 || p.from < firstH2.from)
  return [
    check(
      'comparison',
      'table',
      'comparison table',
      s.tables.length > 0,
      'Has a comparison table.',
      'No comparison table.',
      'Add "## Quick comparison" with a table: one row per feature, one column per option.'
    ),
    check(
      'comparison',
      'verdict-first',
      'verdict up front',
      intro.length > 0,
      'Opens with a short answer before the details.',
      'Goes straight into the details.',
      'Start with the short verdict in one or two sentences: which option suits whom.'
    ),
    check(
      'comparison',
      'who-should',
      'who should buy which',
      sub(s).some((h) => VERDICT.test(h.text)),
      'Ends with who should pick which.',
      'No closing verdict section.',
      'Add "## Who should buy which" with one line per option.'
    )
  ]
}

function local(s: Structure, plain: string): CheckItem[] {
  return [
    check(
      'local',
      'areas',
      'areas served',
      sub(s).some((h) => AREAS.test(h.text)),
      'Lists the areas served.',
      'No section on the areas served.',
      'Add "## Areas we serve" with the real towns and districts you cover.'
    ),
    check(
      'local',
      'prices',
      'prices',
      sub(s).some((h) => PRICES.test(h.text)),
      'Has a prices section.',
      'No prices section.',
      'Add "## Prices": even "from £X" helps people decide to call.'
    ),
    check(
      'local',
      'contact',
      'how to get in touch',
      CONTACT.test(plain) || s.links.length > 0,
      'Tells readers how to get in touch.',
      'Never says how to call, book or get a quote.',
      'Say how to book: a phone number, a link to the booking form, or both.'
    )
  ]
}

/** The format checks for an article; none when the format is not set. */
export function formatChecks(s: Structure, plain: string, format: ArticleFormat | ''): CheckItem[] {
  switch (format) {
    case 'howto':
      return howto(s, plain)
    case 'listicle':
      return listicle(s)
    case 'explainer':
      return explainer(s)
    case 'comparison':
      return comparison(s)
    case 'local':
      return local(s, plain)
    default:
      return []
  }
}
