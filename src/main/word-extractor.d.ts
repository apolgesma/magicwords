// word-extractor ships no types. Only the part MagicWords uses is declared.
declare module 'word-extractor' {
  export interface WordDocument {
    getBody(): string
  }
  export default class WordExtractor {
    extract(source: string | Buffer): Promise<WordDocument>
  }
}
