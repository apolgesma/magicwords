import { describe, expect, it } from 'vitest'
import {
  addAlternatives,
  currentOptions,
  listSpins,
  removeOptionAt,
  replaceAllSpin,
  spinAt,
  spinContaining,
  stripSpins,
  toggleAlternative,
  unspinAt,
  validate
} from '@core/spintax'

describe('listSpins / spinContaining / spinAt', () => {
  const t = 'a {b|{c|d}} e'
  it('lists groups with option ranges and depth', () => {
    const spins = listSpins(t)
    expect(spins).toHaveLength(2)
    expect(spins[0]).toMatchObject({ start: 2, end: 11, depth: 0, options: ['b', '{c|d}'] })
    expect(spins[1]).toMatchObject({ depth: 1, options: ['c', 'd'] })
  })

  it('finds the innermost group', () => {
    expect(spinContaining(t, 6)?.options).toEqual(['c', 'd'])
    expect(spinContaining(t, 3)?.options).toEqual(['b', '{c|d}'])
    expect(spinContaining(t, 0)).toBeNull()
  })

  it('spinAt ignores a cursor outside the braces', () => {
    expect(spinAt(t, 2)).toBeNull() // just before "{"
    expect(spinAt(t, 3)).not.toBeNull()
    expect(spinAt(t, 11)).toBeNull() // just after "}"
  })

  it('ignores unclosed groups', () => {
    expect(listSpins('a {b|c')).toEqual([])
  })

  it('handles escaped braces', () => {
    expect(listSpins('a \\{b\\} c')).toEqual([])
    expect(listSpins('{a\\}')).toEqual([]) // the brace is escaped, so the group is unclosed
  })
})

describe('addAlternatives', () => {
  it('wraps a plain selection', () => {
    const r = addAlternatives('I like help a lot', 7, 11, ['aid', 'assist'])
    expect(r.text).toBe('I like {help|aid|assist} a lot')
    expect(r.text.slice(r.selStart, r.selEnd)).toBe('{help|aid|assist}')
  })

  it('adds to a group when the whole group is selected', () => {
    expect(addAlternatives('x {help|aid} y', 2, 12, ['support']).text).toBe(
      'x {help|aid|support} y'
    )
  })

  it('adds to a group when one whole option is selected', () => {
    expect(addAlternatives('x {big|large} y', 7, 12, ['huge']).text).toBe('x {big|large|huge} y')
  })

  it('tolerates spaces around the selected option', () => {
    // "large" spans 7-12; the option itself is " large " (6-13)
    expect(addAlternatives('{big | large }', 7, 12, ['huge']).text).toBe('{big | large |huge}')
  })

  it('nests when only part of an option is selected', () => {
    const r = addAlternatives('{very good|nice}', 6, 10, ['fine'])
    expect(r.text).toBe('{very {good|fine}|nice}')
    expect(validate(r.text)).toEqual([])
    expect(stripSpins(r.text)).toBe('very good')
  })

  it('skips duplicates ignoring case and spaces', () => {
    expect(addAlternatives('x {big|large} y', 2, 13, ['LARGE', ' big ', 'huge']).text).toBe(
      'x {big|large|huge} y'
    )
  })

  it('returns plain text when there is nothing to add', () => {
    expect(addAlternatives('x big y', 2, 5, ['big']).text).toBe('x big y')
  })

  it('escapes special characters', () => {
    const r = addAlternatives('go', 0, 2, ['a|b', 'c{d}'])
    expect(r.text).toBe('{go|a\\|b|c\\{d\\}}')
    expect(validate(r.text)).toEqual([])
  })

  it('leaves unclosed groups alone and just wraps', () => {
    expect(addAlternatives('{a|b', 1, 2, ['x']).text).toBe('{{a|x}|b')
  })
})

describe('currentOptions', () => {
  it('reports the options of the group a selection belongs to', () => {
    expect(currentOptions('x {big|large} y', 2, 13)?.options).toEqual(['big', 'large'])
    expect(currentOptions('x {big|large} y', 7, 12)?.options).toEqual(['big', 'large'])
    expect(currentOptions('x big y', 2, 5)).toBeNull()
  })
})

describe('toggleAlternative', () => {
  it('adds an alternative that is missing and removes one that is present', () => {
    const a = toggleAlternative('x big y', 2, 5, 'large')
    expect(a.text).toBe('x {big|large} y')
    const b = toggleAlternative(a.text, a.selStart, a.selEnd, 'huge')
    expect(b.text).toBe('x {big|large|huge} y')
    const c = toggleAlternative(b.text, b.selStart, b.selEnd, 'LARGE')
    expect(c.text).toBe('x {big|huge} y')
  })

  it('never removes the original wording', () => {
    const a = toggleAlternative('x big y', 2, 5, 'large')
    expect(toggleAlternative(a.text, a.selStart, a.selEnd, 'big').text).toBe(a.text)
  })

  it('removing the last alternative leaves plain text again', () => {
    const a = toggleAlternative('x big y', 2, 5, 'large')
    const b = toggleAlternative(a.text, a.selStart, a.selEnd, 'large')
    expect(b.text).toBe('x big y')
    expect(b.text.slice(b.selStart, b.selEnd)).toBe('big')
  })
})

describe('unspinAt / removeOptionAt', () => {
  it('unspin keeps the first option', () => {
    expect(unspinAt('a {b|c} d', 4)?.text).toBe('a b d')
    expect(unspinAt('a b d', 2)).toBeNull()
  })

  it('unspin targets the innermost group', () => {
    expect(unspinAt('{a|{b|c}}', 5)?.text).toBe('{a|b}')
  })

  it('removes only the option under the cursor', () => {
    expect(removeOptionAt('{a|b|c}', 3)?.text).toBe('{a|c}')
    expect(removeOptionAt('{a|b|c}', 1)?.text).toBe('{b|c}')
  })

  it('unwraps a group that is left with one option', () => {
    expect(removeOptionAt('x {a|b} y', 6)?.text).toBe('x a y')
    expect(removeOptionAt('x {a|b} y', 3)?.text).toBe('x b y')
  })
})

describe('replaceAllSpin', () => {
  it('applies the group to every other occurrence, matching case', () => {
    const text = 'I {help|aid} you. Help is good. We help.'
    const r = replaceAllSpin(text, 2, 12)
    expect(r.replaced).toBe(2)
    expect(r.text).toBe('I {help|aid} you. {Help|Aid} is good. We {help|aid}.')
    expect(validate(r.text)).toEqual([])
  })

  it('only matches whole words', () => {
    const r = replaceAllSpin('{help|aid} helpful helper', 0, 10)
    expect(r.replaced).toBe(0)
  })

  it('skips occurrences inside other groups', () => {
    const r = replaceAllSpin('{help|aid} and {help me|assist me}', 0, 10)
    expect(r.replaced).toBe(0)
  })

  it('skips protected phrases', () => {
    const r = replaceAllSpin('{help|aid} the help desk', 0, 10, { protectedPhrases: ['help desk'] })
    expect(r.replaced).toBe(0)
  })

  it('does nothing if the range is not a group', () => {
    expect(replaceAllSpin('help help', 0, 4).replaced).toBe(0)
  })
})
