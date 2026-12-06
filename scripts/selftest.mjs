/**
 * Starts the built app headless (no window shown) and checks the whole stack:
 * native SQLite, preload bridge, IPC, the renderer, and the AI features.
 *
 * The AI features talk to a stand-in for the Anthropic service that this script starts, so
 * no real key is needed and nothing is spent. The app only honours the redirect to it in
 * self-test mode.
 *
 *   npm run selftest                     test the build in out/
 *   npm run selftest -- path/to/MagicWords.exe   test a packaged app
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { startFakeAnthropic } from './fakeAnthropic.mjs'
import { startFakeChecks } from './fakeChecks.mjs'
import { startFakeImages } from './fakeImages.mjs'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const packaged = process.argv[2]
const command = packaged ? resolve(packaged) : require('electron')
const args = packaged ? [] : ['.']

/** every kind of request the AI scenario must have caused */
const EXPECTED_TASKS = [
  'ping',
  'synonyms',
  'edit',
  'spin',
  'titles',
  'outline',
  'draft',
  'meta',
  'research',
  'phrases',
  'review',
  'imageprompt'
]

const fake = await startFakeAnthropic()
const fakeChecks = await startFakeChecks()
const fakeImages = await startFakeImages()

const child = spawn(command, args, {
  cwd: root,
  env: {
    ...process.env,
    MW_SELFTEST: '1',
    MW_AI_BASE_URL: fake.url,
    MW_CHECKS_BASE_URL: fakeChecks.url,
    MW_IMAGES_BASE_URL: fakeImages.url
  },
  stdio: ['ignore', 'pipe', 'pipe']
})

let output = ''
child.stdout.on('data', (d) => (output += d))
child.stderr.on('data', (d) => (output += d))

const finish = async (code) => {
  fake.closeAllConnections()
  fakeChecks.closeAllConnections()
  fakeImages.closeAllConnections()
  await fake.close()
  await fakeChecks.close()
  await fakeImages.close()
  process.exit(code)
}

const timer = setTimeout(async () => {
  child.kill()
  console.error('Self-test timed out after 240 s.\n' + output.slice(-2000))
  await finish(1)
}, 240_000)

child.on('exit', async (code) => {
  clearTimeout(timer)
  const line = output.split(/\r?\n/).find((l) => l.startsWith('SELFTEST '))
  if (!line) {
    console.error(`Self-test printed no result (exit code ${code}).\n` + output.slice(-2000))
    return finish(1)
  }
  const result = JSON.parse(line.slice('SELFTEST '.length))

  // what actually reached the (fake) service, seen from outside the app
  const seen = fake.requests.map((r) => r.task)
  const missing = EXPECTED_TASKS.filter((t) => !seen.includes(t))
  result.aiRequests = Object.fromEntries(
    [...new Set(seen)].map((t) => [t, seen.filter((x) => x === t).length])
  )
  if (missing.length > 0 && result.ok) {
    result.ok = false
    result.error = `The AI scenario never sent: ${missing.join(', ')}`
  }
  // every request must have carried the key the user typed in the settings dialog
  const keys = new Set(fake.requests.map((r) => String(r.headers.authorization ?? '')))
  result.aiKeysSeen = [...keys].map((k) => k.replace(/.(?=.{4})/g, '*'))

  // what reached the (fake) paid services, seen from outside the app
  const calls = fakeChecks.requests
  result.checkRequests = Object.fromEntries(
    [...new Set(calls.map((r) => `${r.provider} ${r.method} ${r.path}`))].map((k) => [
      k,
      calls.filter((r) => `${r.provider} ${r.method} ${r.path}` === k).length
    ])
  )
  const needed = [
    'copyscape POST /api/',
    'copyscape GET /api/',
    'originality POST /api/v3/scan',
    'originality GET /api/v3/account/balance',
    'gptzero POST /v2/predict/text',
    'gptzero GET /v3/usage-stats'
  ]
  const unseen = needed.filter((k) => !(k in result.checkRequests))
  if (unseen.length > 0 && result.ok) {
    result.ok = false
    result.error = `The paid-check scenario never called: ${unseen.join(', ')}`
  }
  // a real plagiarism search must carry the spend limit and full comparisons, and never test mode
  const searches = calls.filter((r) => r.provider === 'copyscape' && r.query.o === 'csearch')
  if (
    result.ok &&
    !searches.every((r) => r.query.l === '0.50' && r.query.c === '3' && !r.query.x)
  ) {
    result.ok = false
    result.error = 'A Copyscape search was sent without the spend limit, or in test mode.'
  }
  // the article must not be kept on Originality.ai's side
  const scans = calls.filter((r) => r.provider === 'originality' && r.path.endsWith('/scan'))
  if (result.ok && !scans.every((r) => r.flags?.store === false && r.flags?.facts === false)) {
    result.ok = false
    result.error = 'An Originality.ai scan asked for more than was needed.'
  }

  // what reached the (fake) picture services
  const pics = fakeImages.requests
  result.imageRequests = Object.fromEntries(
    [
      ...new Set(
        pics.map((r) => `${r.method} ${r.path.replace(/\/(unsplash|pexels)-\d+\.png$/, '/*.png')}`)
      )
    ].map((k) => [
      k,
      pics.filter(
        (r) => `${r.method} ${r.path.replace(/\/(unsplash|pexels)-\d+\.png$/, '/*.png')}` === k
      ).length
    ])
  )
  const picNeeded = [
    'GET /unsplash/search/photos',
    'GET /pexels/v1/search',
    'POST /openai/v1/images/generations'
  ]
  const picUnseen = picNeeded.filter((k) => !(k in result.imageRequests))
  if (picUnseen.length > 0 && result.ok) {
    result.ok = false
    result.error = `The picture scenario never called: ${picUnseen.join(', ')}`
  }
  // Unsplash asks to be told when a photo is used; every call to a service carried a key
  if (result.ok && !pics.some((r) => /^\/unsplash\/photos\/[^/]+\/download$/.test(r.path))) {
    result.ok = false
    result.error = 'Inserting an Unsplash photo did not report it as used.'
  }
  if (result.ok && !pics.every((r) => r.keyed || r.path.startsWith('/img/'))) {
    result.ok = false
    result.error = 'A picture service was called without its key.'
  }

  console.log(JSON.stringify(result, null, 2))
  await finish(result.ok ? 0 : 1)
})
