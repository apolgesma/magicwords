import { describe, expect, it } from 'vitest'
import {
  analyze,
  countVariants,
  createRng,
  findPhraseRanges,
  fromSpinTags,
  generateMany,
  generateOne,
  parse,
  serialize,
  stripSpins,
  toSpinTags,
  validate,
  wrapSelection
} from '@core/spintax'

describe('parse', () => {
  it('parses plain text', () => {
    const r = parse('hello world')
    expect(r.errors).toEqual([])
    expect(r.nodes).toHaveLength(1)
  })

  it('parses a simple group', () => {
    const { nodes, errors } = parse('a {b|c} d')
    expect(errors).toEqual([])
    expect(nodes.map((n) => n.type)).toEqual(['text', 'spin', 'text'])
  })

  it('parses nested groups', () => {
    const { nodes, errors } = parse('{a|{b|c}}')
    expect(errors).toEqual([])
    const spin = nodes[0]
    expect(spin?.type).toBe('spin')
    if (spin?.type === 'spin') {
      expect(spin.options).toHaveLength(2)
      expect(spin.options[1]?.[0]?.type).toBe('spin')
    }
  })

  it('treats | outside a group as plain text', () => {
    expect(stripSpins('a | b')).toBe('a | b')
  })

  it('supports escapes', () => {
    expect(stripSpins('\\{not a spin\\} and \\| and \\\\')).toBe('{not a spin} and | and \\')
  })

  it('supports empty options', () => {
    const { nodes } = parse('very {|really }good')
    expect(countVariants(nodes)).toBe(2n)
    expect(stripSpins('very {|really }good')).toBe('very good')
  })

  it('reports an unclosed group and recovers', () => {
    const r = parse('a {b|c')
    expect(r.errors.map((e) => e.code)).toEqual(['unclosed-spin'])
    expect(r.errors[0]?.pos).toBe(2)
    expect(stripSpins('a {b|c')).toBe('a b')
  })

  it('reports a stray closing brace as text', () => {
    const r = parse('a } b')
    expect(r.errors.map((e) => e.code)).toEqual(['unexpected-close'])
    expect(r.errors[0]?.pos).toBe(2)
    expect(stripSpins('a } b')).toBe('a } b')
  })

  it('warns about empty groups', () => {
    const errs = validate('x {} y')
    expect(errs).toHaveLength(1)
    expect(errs[0]?.severity).toBe('warning')
  })

  it('does not blow the stack on absurd nesting', () => {
    const deep = '{'.repeat(5000) + 'x' + '}'.repeat(5000)
    const r = parse(deep)
    expect(r.errors.some((e) => e.code === 'too-deep')).toBe(true)
  })

  it('round-trips through serialize', () => {
    const src = 'The {quick|fast|{very |}speedy} fox \\{literal\\} {jumps|leaps}.'
    expect(serialize(parse(src).nodes)).toBe(src)
  })

  it('records source positions', () => {
    const { nodes } = parse('ab {c|d} ef')
    const spin = nodes[1]
    expect(spin).toMatchObject({ type: 'spin', start: 3, end: 8 })
  })
})

describe('countVariants', () => {
  it('multiplies siblings and adds alternatives', () => {
    expect(countVariants(parse('{a|b} {c|d|e}').nodes)).toBe(6n)
    expect(countVariants(parse('{a|{b|c}}').nodes)).toBe(3n)
    expect(countVariants(parse('plain').nodes)).toBe(1n)
  })

  it('handles huge counts without overflow', () => {
    const src = Array.from({ length: 100 }, () => '{a|b|c|d}').join(' ')
    expect(countVariants(parse(src).nodes)).toBe(4n ** 100n)
  })
})

describe('generation', () => {
  const src = 'The {quick|fast} {brown|red} fox {jumps|leaps} over the {lazy|sleepy} dog.'

  it('is repeatable with a seed', () => {
    const { nodes } = parse(src)
    const a = generateOne(nodes, createRng(42))
    const b = generateOne(nodes, createRng(42))
    expect(a).toBe(b)
    expect(generateMany(nodes, 5, { seed: 'abc' }).versions).toEqual(
      generateMany(nodes, 5, { seed: 'abc' }).versions
    )
  })

  it('gives different versions for different fractional seeds (Math.random)', () => {
    // the Rewrite and Export dialogs pass Math.random(); these all used to become seed 0
    const { nodes } = parse(src)
    const seeds = [0.11, 0.42, 0.73, 0.9051, 0.000123]
    const versions = seeds.map((s) => generateOne(nodes, createRng(s)))
    expect(new Set(versions).size).toBeGreaterThan(1)
    expect(generateOne(nodes, createRng(0.42))).toBe(generateOne(nodes, createRng(0.42)))
  })

  it('returns unique versions', () => {
    const { nodes } = parse(src)
    const r = generateMany(nodes, 10, { seed: 1 })
    expect(new Set(r.versions).size).toBe(10)
    expect(r.exhausted).toBe(false)
  })

  it('returns every version when asked for more than exist', () => {
    const { nodes } = parse('{a|b} {c|d}')
    const r = generateMany(nodes, 50, { seed: 1 })
    expect(r.versions).toHaveLength(4)
    expect(r.exhausted).toBe(true)
  })

  it('does not return duplicates when options repeat', () => {
    const { nodes } = parse('{a|a|b}')
    const r = generateMany(nodes, 10, { seed: 1 })
    expect(r.versions.sort()).toEqual(['a', 'b'])
  })

  it('only returns versions that keep required phrases', () => {
    const { nodes } = parse('Buy {red widgets|blue widgets|cheap things} {now|today}')
    const r = generateMany(nodes, 10, { seed: 3, required: ['widgets'] })
    expect(r.versions.length).toBeGreaterThan(0)
    for (const v of r.versions) expect(v.toLowerCase()).toContain('widgets')
    expect(r.rejected).toBeGreaterThan(0)
  })

  it('works on large spaces without enumerating', () => {
    const big = Array.from({ length: 30 }, () => '{a|b|c}').join(' ')
    const r = generateMany(parse(big).nodes, 200, { seed: 9 })
    expect(r.versions).toHaveLength(200)
    expect(new Set(r.versions).size).toBe(200)
  })

  it('generates 1000 versions quickly', () => {
    const para = Array.from({ length: 40 }, () => '{one|two|three|four} word').join(' ')
    const t = Date.now()
    const r = generateMany(parse(para).nodes, 1000, { seed: 1 })
    expect(r.versions).toHaveLength(1000)
    expect(Date.now() - t).toBeLessThan(2000)
  })
})

describe('phrase matching', () => {
  it('matches whole words case-insensitively', () => {
    const r = findPhraseRanges('Red widgets and redwidgets. RED WIDGETS!', ['red widgets'])
    expect(r.map((x) => x.start)).toEqual([0, 28])
  })

  it('prefers the longest phrase', () => {
    const r = findPhraseRanges('buy red widgets', ['red', 'red widgets'])
    expect(r).toHaveLength(1)
    expect(r[0]?.phrase).toBe('red widgets')
  })

  it('normalises curly apostrophes', () => {
    expect(findPhraseRanges('it’s fine', ["it's"])).toHaveLength(1)
  })
})

describe('spin tags', () => {
  it('converts both ways', () => {
    expect(toSpinTags('a {b|c} d')).toBe('a [spin]b|c[/spin] d')
    expect(fromSpinTags('a [spin]b|c[/spin] d')).toBe('a {b|c} d')
  })

  it('handles nesting', () => {
    const braces = '{a|{b|c}}'
    expect(fromSpinTags(toSpinTags(braces))).toBe(braces)
  })

  it('protects literal braces when importing tag format', () => {
    const out = fromSpinTags('use {name} here [spin]x|y[/spin]')
    expect(stripSpins(out)).toBe('use {name} here x')
    expect(validate(out)).toEqual([])
  })
})

describe('stripSpins', () => {
  it('picks the requested option', () => {
    const s = 'a {bb|c|dddd} e'
    expect(stripSpins(s)).toBe('a bb e')
    expect(stripSpins(s, 'last')).toBe('a dddd e')
    expect(stripSpins(s, 'longest')).toBe('a dddd e')
    expect(stripSpins(s, 'shortest')).toBe('a c e')
  })
})

describe('analyze', () => {
  it('counts words, groups, depth and rewritten percent', () => {
    const s = analyze('The {quick|fast} brown fox {jumps|{leaps|bounds}} over it.')
    expect(s.words).toBe(7) // The quick brown fox jumps over it
    expect(s.spinGroups).toBe(3)
    expect(s.maxDepth).toBe(2)
    expect(s.spunWords).toBe(2) // quick, jumps
    expect(s.rewrittenPercent).toBe(28.6)
    expect(s.variants).toBe(6n) // 2 x (1 + 2)
  })

  it('handles empty input', () => {
    expect(analyze('').rewrittenPercent).toBe(0)
  })
})

describe('wrapSelection', () => {
  it('wraps a plain selection', () => {
    const r = wrapSelection('I like help a lot', 7, 11, ['aid', 'assist'])
    expect(r.text).toBe('I like {help|aid|assist} a lot')
    expect(r.text.slice(r.selStart, r.selEnd)).toBe('{help|aid|assist}')
  })

  it('extends an existing group instead of nesting', () => {
    const r = wrapSelection('x {help|aid} y', 2, 12, ['aid', 'support'])
    expect(r.text).toBe('x {help|aid|support} y')
  })

  it('escapes special characters in alternatives', () => {
    const r = wrapSelection('go', 0, 2, ['a|b'])
    expect(r.text).toBe('{go|a\\|b}')
    expect(validate(r.text)).toEqual([])
  })
})
