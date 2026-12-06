import { describe, expect, it } from 'vitest'
import {
  ARTICLE_FORMATS,
  FORMATS,
  fillFormat,
  formatSections,
  isArticleFormat,
  type ArticleFormat
} from '@core/formats'
import { formatChecks } from '@core/seo/formatCheck'
import { runSeoCheck } from '@core/seo/seoCheck'
import { EMPTY_META } from '@core/seo/types'
import { parseStructure } from '@core/text/markdown'
import { stripSpins } from '@core/spintax/convert'
import { findPlaceholders, fillTemplate } from '@core/spintax/template'
import { parse } from '@core/spintax/parse'
import { draftPrompt, outlinePrompt, titlesPrompt, type Brief } from '@core/ai/prompts'
import { formatFromCell, parseBulkInput } from '@core/ai/bulkInput'
import { Library } from '../src/main/db/library'
import { menuTemplate } from '../src/main/menu'

/** Fill every field with its example, then pick the first option of every spin. */
function sample(f: ArticleFormat): string {
  const values = Object.fromEntries(FORMATS[f].fields.map((x) => [x.name, x.example]))
  return stripSpins(fillFormat(f, values), 'first')
}

const brief: Brief = {
  keyword: 'clean a coffee grinder',
  secondary: [],
  audience: '',
  tone: '',
  words: 1000
}
const text = (s: string | Array<{ text: string }>): string =>
  typeof s === 'string' ? s : s.map((b) => b.text).join('\n')

describe('format definitions', () => {
  it('has five formats, each with a template, fields and rules', () => {
    expect(ARTICLE_FORMATS).toHaveLength(5)
    for (const f of ARTICLE_FORMATS) {
      const info = FORMATS[f]
      expect(info.id).toBe(f)
      expect(info.template.startsWith('# ')).toBe(true)
      expect(info.rules.title && info.rules.outline && info.rules.intro).toBeTruthy()
      // every field is used in the template as a [placeholder]
      const used = findPlaceholders(info.template).map((p) => p.toLowerCase())
      for (const field of info.fields) expect(used).toContain(field.name.toLowerCase())
    }
  })

  it('templates are valid spintax with one title and an FAQ', () => {
    for (const f of ARTICLE_FORMATS) {
      expect(() => parse(FORMATS[f].template)).not.toThrow()
      const s = parseStructure(sample(f))
      expect(s.headings.filter((h) => h.level === 1)).toHaveLength(1)
      expect(s.headings.some((h) => /faq/i.test(h.text))).toBe(true)
    }
  })

  it('every starter template passes its own format checks', () => {
    for (const f of ARTICLE_FORMATS) {
      const plain = sample(f)
      const items = formatChecks(parseStructure(plain), plain, f)
      expect(items.length).toBeGreaterThan(0)
      expect(items.filter((i) => i.status !== 'pass').map((i) => i.label)).toEqual([])
    }
  })

  it('recognises format ids only', () => {
    expect(isArticleFormat('howto')).toBe(true)
    expect(isArticleFormat('How-to')).toBe(false)
    expect(isArticleFormat(undefined)).toBe(false)
  })
})

describe('fillFormat', () => {
  it('fills the given fields and leaves empty ones as placeholders', () => {
    const t = fillFormat('local', { service: 'boiler repair', city: '  ' })
    expect(t).toContain('boiler repair in [city]')
    expect(t).not.toContain('[service]')
  })

  it('takes values literally, even with $ signs', () => {
    expect(fillFormat('howto', { task: 'save $5 a day' })).toContain('How to save $5 a day')
  })

  it('leaves [city] for a CSV template to fill', () => {
    const t = fillFormat('local', { service: 'boiler repair' })
    expect(fillTemplate(t, { city: 'Leeds' })).toContain('boiler repair in Leeds')
  })
})

describe('format checks', () => {
  const general = `# Coffee grinders

Coffee grinders come in many kinds.

## History

People have ground coffee for centuries.

## Today

Most grinders are electric.
`

  it('warns when a general article lacks the parts of the format', () => {
    for (const f of ARTICLE_FORMATS) {
      const items = formatChecks(parseStructure(general), general, f)
      expect(items.some((i) => i.status === 'warn')).toBe(true)
      for (const i of items) {
        expect(i.id.startsWith('format-')).toBe(true)
        expect(i.label.startsWith(FORMATS[f].name)).toBe(true)
        if (i.status === 'warn') expect(i.fix).toBeTruthy()
      }
    }
  })

  it('adds nothing without a format', () => {
    expect(formatChecks(parseStructure(general), general, '')).toEqual([])
  })

  it('accepts a numbered list as how-to steps', () => {
    const t = `# How to brew tea

Brewing tea takes five minutes.

## What you need

- a kettle
- a cup

## Steps

1. Boil water.
2. Add the tea.
3. Wait three minutes.

## Common mistakes

Water that is too hot.
`
    const items = formatChecks(parseStructure(t), t, 'howto')
    expect(items.find((i) => i.id === 'format-steps')?.status).toBe('pass')
  })

  it('finds steps out of order and a list count that does not match the title', () => {
    const how =
      '# How to x\n\nIntro.\n\n## Step 1: a\n\nx\n\n## Step 3: b\n\nx\n\n## Step 2: c\n\nx\n'
    const order = formatChecks(parseStructure(how), how, 'howto').find(
      (i) => i.id === 'format-step-order'
    )
    expect(order?.status).toBe('warn')
    expect(order?.at).toHaveLength(3)

    const list = '# 7 Ways to x\n\nIntro.\n\n## 1. a\n\nx\n\n## 2. b\n\nx\n\n## 3. c\n\nx\n'
    const count = formatChecks(parseStructure(list), list, 'listicle').find(
      (i) => i.id === 'format-count'
    )
    expect(count?.status).toBe('warn')
    expect(count?.detail).toContain('7')
  })

  it('show in the SEO report only when the article has a format', () => {
    const plain = sample('comparison')
    const without = runSeoCheck(plain, { meta: EMPTY_META })
    const withFormat = runSeoCheck(plain, { meta: { ...EMPTY_META, format: 'comparison' } })
    expect(without.items.some((i) => i.id.startsWith('format-'))).toBe(false)
    expect(withFormat.items.filter((i) => i.id.startsWith('format-'))).toHaveLength(3)
  })
})

describe('Claude prompts with a format', () => {
  it('adds the format rules to titles, outline and introduction', () => {
    const b: Brief = { ...brief, format: 'howto' }
    expect(text(titlesPrompt(b).system)).toContain('FORMAT (How-to guide)')
    expect(text(titlesPrompt(b).system)).not.toContain('Give them different angles')
    expect(text(outlinePrompt(b, 'How to clean a grinder', 5).system)).toContain('Step N')
    const intro = draftPrompt({
      brief: b,
      title: 't',
      outline: [{ heading: 'h', points: [] }],
      part: { kind: 'intro' },
      written: ''
    })
    expect(intro.user).toContain(FORMATS.howto.rules.intro)
    expect(text(intro.system as Array<{ text: string }>)).toContain('Format: How-to guide')
  })

  it('leaves the prompts as they were without a format', () => {
    expect(text(titlesPrompt(brief).system)).not.toContain('FORMAT')
    expect(text(outlinePrompt(brief, 't', 5).system)).not.toContain('FORMAT')
    expect(text(titlesPrompt(brief).system)).toContain('Give them different angles')
  })

  it('plans the sections the format needs', () => {
    expect(formatSections(undefined, 5)).toBe(5)
    expect(formatSections('local', 7)).toBe(4)
    expect(formatSections('listicle', 5)).toBe(6)
    expect(formatSections('howto', 2)).toBe(4)
    expect(formatSections('listicle', 14)).toBe(14)
  })
})

describe('bulk input format column', () => {
  it('reads ids and plain words', () => {
    const r = parseBulkInput(
      'keyword,format\nclean a grinder,how-to\nbest grinders,list\nburr grinder,what is\nA vs B,Review\nrepair leeds,local\nplain,banana\n'
    )
    expect(r.items.map((i) => i.format)).toEqual([
      'howto',
      'listicle',
      'explainer',
      'comparison',
      'local',
      undefined
    ])
    expect(r.columns).toContain('format')
  })

  it('maps format names', () => {
    expect(formatFromCell('comparison')).toBe('comparison')
    expect(formatFromCell('List article')).toBe('listicle')
    expect(formatFromCell('')).toBeUndefined()
  })
})

describe('storage and menu', () => {
  it('keeps the format with a saved article and drops unknown values', () => {
    const lib = new Library(':memory:')
    try {
      const p = lib.createProject('P')
      const a = lib.createArticle(p.id, 'A', 'text', { format: 'listicle' })
      expect(lib.getArticle(a.id)?.meta.format).toBe('listicle')
      lib.db.prepare('UPDATE articles SET meta = ? WHERE id = ?').run('{"format":"poem"}', a.id)
      expect(lib.getArticle(a.id)?.meta.format).toBe('')
    } finally {
      lib.close()
    }
  })

  it('has New from a format in the File menu', () => {
    const t = menuTemplate({ isMac: false, dev: false, send: () => {}, openLog: () => {} })
    const file = t[0]?.submenu as Electron.MenuItemConstructorOptions[]
    expect(file.map((i) => i.id)).toContain('formats')
  })
})
