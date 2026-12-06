/** A saved spin: the phrase to look for and the alternatives to offer for it. */
export interface Token {
  phrase: string
  alternatives: string[]
}

export interface AppliedToken {
  phrase: string
  start: number
  end: number
}
