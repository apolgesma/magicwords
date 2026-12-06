import nspell from 'nspell'

type Speller = ReturnType<typeof nspell>

/** English spell checker (Hunspell en_US via nspell). Words the user adds are remembered by the caller. */
export class SpellService {
  private readonly cache = new Map<string, boolean>()

  private constructor(private readonly spell: Speller) {}

  static async create(userWords: string[] = []): Promise<SpellService> {
    const { default: dict } = await import('dictionary-en')
    const spell = nspell({ aff: Buffer.from(dict.aff), dic: Buffer.from(dict.dic) })
    for (const w of userWords) spell.add(w)
    return new SpellService(spell)
  }

  private isCorrect(word: string): boolean {
    const w = word.replace(/[‘’]/g, "'")
    const hit = this.cache.get(w)
    if (hit !== undefined) return hit
    let ok: boolean
    if (w.length < 2 || /\d/.test(w) || /^[A-Z]{2,}$/.test(w))
      ok = true // numbers, acronyms
    else if (w.includes('-')) ok = w.split('-').every((p) => !p || this.isCorrect(p))
    else ok = this.spell.correct(w) || this.spell.correct(w.toLowerCase())
    this.cache.set(w, ok)
    return ok
  }

  /** The distinct words from the list that are misspelled. */
  misspelled(words: string[]): string[] {
    return [...new Set(words)].filter((w) => !this.isCorrect(w))
  }

  suggest(word: string, limit = 8): string[] {
    return this.spell.suggest(word.replace(/[‘’]/g, "'")).slice(0, limit)
  }

  add(word: string): void {
    this.spell.add(word)
    this.cache.clear()
  }
}
