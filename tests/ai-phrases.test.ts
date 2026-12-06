import { describe, expect, it } from 'vitest'
import { AiParseError, parsePhrases } from '../src/core/ai/parse'
import { phrasesPrompt } from '../src/core/ai/prompts'
import { Library } from '../src/main/db/library'

describe('phrasesPrompt', () => {
  it('asks for the count and topic, uses the writing model and skips known phrases', () => {
    const p = phrasesPrompt({ topic: 'home improvement', count: 50, existing: ['in order to'] })
    const system = String(p.system)
    expect(p.task).toBe('phrases')
    expect(p.tier).toBe('quality')
    expect(system).toMatch(/^TASK: phrases/)
    expect(system).toContain('exactly 50 entries')
    expect(system).toContain('in order to')
    expect(system).toContain('ANY sentence')
    expect(p.user).toBe('Topic: home improvement')
    expect(p.maxTokens).toBeGreaterThan(50 * 35)
  })

  it('falls back to everyday writing when there is no topic', () => {
    expect(phrasesPrompt({ count: 25 }).user).toBe('Topic: general everyday article writing')
  })
})

describe('parsePhrases', () => {
  it('reads phrases and alternatives, dropping repeats and anything that would break spins', () => {
    const reply = JSON.stringify({
      phrases: [
        { phrase: 'in order to', alternatives: ['so as to', 'to', 'In order to'] },
        { phrase: 'In Order To', alternatives: ['so that'] }, // duplicate phrase
        { phrase: 'a lot of', alternatives: ['many', '{lots|plenty}', 'a|b', 'plenty of'] },
        { phrase: 'take care of', alternatives: ['take care of'] }, // nothing left
        { phrase: 'bad {phrase}', alternatives: ['fine'] },
        { phrase: 'as well as', alternatives: 'not a list' },
        'junk'
      ]
    })
    expect(parsePhrases('Here you go:\n' + reply)).toEqual([
      { phrase: 'in order to', alternatives: ['so as to', 'to'] },
      { phrase: 'a lot of', alternatives: ['many', 'plenty of'] }
    ])
  })

  it('refuses a reply with nothing usable', () => {
    expect(() => parsePhrases('{"phrases": []}')).toThrow(AiParseError)
    expect(() => parsePhrases('no json here')).toThrow()
  })
})

describe('Library.addCustomSynonymsMany', () => {
  it('adds new entries and merges into existing ones in one go', () => {
    const lib = new Library(':memory:')
    try {
      lib.addCustomSynonyms('in order to', ['so as to'])
      const r = lib.addCustomSynonymsMany([
        { phrase: 'in order to', alternatives: ['so as to', 'to'] },
        { phrase: 'a lot of', alternatives: ['many'] },
        { phrase: 'in order to', alternatives: ['to'] } // nothing new
      ])
      expect(r).toEqual({ added: 1, updated: 1, skipped: 1 })
      const all = lib.listCustomSynonyms()
      expect(all.find((t) => t.phrase === 'in order to')?.alternatives).toEqual(['so as to', 'to'])
      expect(all.find((t) => t.phrase === 'a lot of')?.alternatives).toEqual(['many'])
    } finally {
      lib.close()
    }
  })
})
