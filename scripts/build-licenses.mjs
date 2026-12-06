/**
 * Collects the licence of every open-source package that ships inside MagicWords into
 * resources/licenses/third-party.json, for the About → Licences screen.
 *
 * Included: every production dependency (they are copied into the app), the React packages that
 * are bundled into the window, and Electron itself. Type declarations (@types) are left out:
 * they are not part of the app.
 *
 *   npm run build:licenses
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))

/** dev-only packages that end up inside the app anyway (bundled into the window, or the runtime) */
const BUNDLED = ['react', 'react-dom', 'scheduler', 'electron']

const LICENCE_FILE = /^(licen[sc]e|copying|notice)(\.|-|$)/i

const seen = new Map()
for (const [path, info] of Object.entries(lock.packages ?? {})) {
  if (!path) continue // the project itself
  const name = info.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
  if (name.startsWith('@types/')) continue
  if (info.dev && !BUNDLED.includes(name)) continue
  const dir = join(root, path)
  if (!existsSync(dir)) continue // an optional package for another system
  const id = `${name}@${info.version}`
  if (seen.has(id)) continue

  const files = readdirSync(dir)
    .filter((f) => LICENCE_FILE.test(f))
    .sort()
  const text = files
    .map((f) => readFileSync(join(dir, f), 'utf8').trim())
    .join('\n\n----------------------------------------\n\n')
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const license = info.license ?? pkg.license ?? 'see the package'
  seen.set(id, {
    name,
    version: info.version,
    license: typeof license === 'string' ? license : JSON.stringify(license),
    text:
      text ||
      `This package (${name} ${info.version}) does not include a licence file. Its package.json says: ${license}.` +
        (pkg.author
          ? `\nAuthor: ${typeof pkg.author === 'string' ? pkg.author : pkg.author.name}`
          : '')
  })
}

const list = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
writeFileSync(
  join(root, 'resources/licenses/third-party.json'),
  JSON.stringify(list, null, 1) + '\n'
)
const missing = list.filter((p) => p.text.startsWith('This package')).map((p) => p.name)
console.log(
  `Wrote resources/licenses/third-party.json: ${list.length} packages` +
    (missing.length ? `; without a licence file: ${missing.join(', ')}` : '')
)
