/**
 * Saves the screens of the tutorial video: the built app, headless, steps through the coffee
 * grinder article and writes one 3200×1800 PNG per step.
 *
 *   node scripts/video-shots.mjs <folder> [path/to/MagicWords.exe]
 *   MW_VIDEO_ONLY=seo,quality node scripts/video-shots.mjs <folder>   only some of them
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { startFakeAnthropic } from './fakeAnthropic.mjs'

const require = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '..')
const [dir, packaged] = process.argv.slice(2)
if (!dir) {
  console.error('Usage: node scripts/video-shots.mjs <folder> [path/to/MagicWords.exe]')
  process.exit(2)
}
const command = packaged ? resolve(packaged) : require('electron')
const args = packaged ? [] : ['.']

// nothing is sent to it: the AI screen stops before Rewrite. It is there so no real service is ever reached.
const fake = await startFakeAnthropic()
// the mass-rewrite screen shows its output folder: use one that does not name the user, then remove it
const publicDocs = join(process.env.PUBLIC ?? tmpdir(), 'Documents')
const massOut = join(publicDocs, 'MagicWords', 'Coffee grinder')
const massOutExisted = existsSync(join(publicDocs, 'MagicWords'))
const child = spawn(command, args, {
  cwd: root,
  env: {
    ...process.env,
    MW_SELFTEST: '1',
    MW_AI_BASE_URL: fake.url,
    MW_VIDEO_SHOTS: resolve(dir),
    MW_VIDEO_OUT: massOut
  },
  stdio: ['ignore', 'pipe', 'pipe']
})
let output = ''
child.stdout.on('data', (d) => (output += d))
child.stderr.on('data', (d) => (output += d))
const timer = setTimeout(() => child.kill(), 120_000)
child.on('exit', async (code) => {
  clearTimeout(timer)
  fake.closeAllConnections()
  await fake.close()
  if (!massOutExisted) rmSync(join(publicDocs, 'MagicWords'), { recursive: true, force: true })
  else rmSync(massOut, { recursive: true, force: true })
  const line = output.split(/\r?\n/).find((l) => l.startsWith('SELFTEST '))
  if (!line) {
    console.error(`No result (exit code ${code}).\n` + output.slice(-2000))
    process.exit(1)
  }
  const result = JSON.parse(line.slice('SELFTEST '.length))
  console.log(JSON.stringify(result, null, 2))
  process.exit(result.ok ? 0 : 1)
})
