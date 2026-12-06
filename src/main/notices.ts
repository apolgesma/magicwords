import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Notice {
  /** what it is, e.g. "WordNet 3.1" or "react 19.3.1" */
  name: string
  /** what MagicWords uses it for, or its licence name */
  note: string
  text: string
}

interface ThirdParty {
  name: string
  version: string
  license: string
  text: string
}

/**
 * The licences shown on the About → Licences screen: the data MagicWords ships with, then every
 * open-source package inside the app (written by scripts/build-licenses.mjs at build time).
 */
export function readNotices(licensesDir: string): Notice[] {
  const out: Notice[] = []
  const wordnet = join(licensesDir, 'WORDNET-LICENSE.txt')
  if (existsSync(wordnet)) {
    out.push({
      name: 'WordNet 3.1',
      note: 'The built-in thesaurus (Princeton University)',
      text: readFileSync(wordnet, 'utf8')
    })
  }
  const moby = join(licensesDir, 'MOBY-NOTICE.txt')
  if (existsSync(moby)) {
    out.push({
      name: 'Moby Thesaurus II',
      note: 'More synonyms (public domain)',
      text: readFileSync(moby, 'utf8')
    })
  }
  const json = join(licensesDir, 'third-party.json')
  if (existsSync(json)) {
    try {
      const list = JSON.parse(readFileSync(json, 'utf8')) as ThirdParty[]
      for (const p of list) {
        out.push({ name: `${p.name} ${p.version}`, note: p.license, text: p.text })
      }
    } catch {
      out.push({
        name: 'Open-source packages',
        note: 'unreadable',
        text: 'The list of packages could not be read.'
      })
    }
  } else {
    out.push({
      name: 'Open-source packages',
      note: 'missing',
      text: 'The list of open-source packages was not built. Run: npm run build:licenses'
    })
  }
  return out
}
