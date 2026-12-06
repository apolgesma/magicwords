/**
 * Draws build/icon.svg into the PNG icons the installers and the window use:
 *
 *   build/icon.png      1024 px: electron-builder makes the .ico (Windows) and .icns (macOS) from it
 *   resources/icon.png   256 px: the window and task-bar icon on Windows and Linux
 *
 * Runs inside Electron, which draws the SVG exactly as the app would:
 *   npm run build:icon
 */
import { app, BrowserWindow } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const svg = readFileSync(resolve(root, 'build/icon.svg'), 'utf8')

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1024,
    height: 1024,
    show: false,
    transparent: true,
    frame: false,
    webPreferences: { offscreen: true, javascript: false }
  })
  const html = `<html><body style="margin:0;background:transparent">${svg}</body></html>`
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await new Promise((r) => setTimeout(r, 300))
  // the capture is in screen pixels, which can be more than 1024 on a high-DPI screen
  const shot = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 })
  const big = shot.resize({ width: 1024, height: 1024, quality: 'best' })
  writeFileSync(resolve(root, 'build/icon.png'), big.toPNG())
  writeFileSync(
    resolve(root, 'resources/icon.png'),
    big.resize({ width: 256, height: 256, quality: 'best' }).toPNG()
  )
  console.log('Wrote build/icon.png (1024) and resources/icon.png (256)')
  app.quit()
})
