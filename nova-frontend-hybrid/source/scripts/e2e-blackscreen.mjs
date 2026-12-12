/**
 * Repro / guard: load hybrid dist under a tokenized fake desktop session
 * with REAL backend response shapes (including object logs + Windows path).
 * Fails if the renderer goes black or logs React/console errors.
 */
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createFakeDesktopServer, FAKE_PORT, FAKE_TOKEN } from './fake-desktop-backend.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const distDir = path.resolve(__dirname, '../dist')

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('dist/ missing — run npm run build first')
  process.exit(1)
}

const server = createFakeDesktopServer({
  distDir,
  workspaceRoot: 'C:\\Users\\nova\\Documents\\Project',
})

await new Promise((resolve, reject) => {
  server.listen(FAKE_PORT, '127.0.0.1', resolve)
  server.on('error', reject)
})

const url = `http://127.0.0.1:${FAKE_PORT}/${FAKE_TOKEN}/`
const consoleErrors = []
const pageErrors = []

const browser = await chromium.launch({ headless: true })
const page = await browser.newPage()
await page.addInitScript(() => {
  window.__NOVA_BUILD_ID__ = 'e2e-test'
  window.novaDesktop = {
    setLocale() {},
    pickDirectory: async () => 'C:\\Users\\nova\\Documents\\Project',
    pickModelFile: async () => null,
    onDictationToggle() {
      return () => {}
    },
    reportDictation() {},
  }
})
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text())
})
page.on('pageerror', (err) => pageErrors.push(String(err)))

await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 })
await page.waitForTimeout(1500)

const bodyText = await page.locator('body').innerText()
const rootChildren = await page.locator('#root > *').count()
const fatal = await page.locator('[data-testid="fatal-error-screen"]').count()
const bootVisible = await page.locator('#nova-boot-fallback:not([hidden])').count()
const mode = await page.locator('[data-testid="api-mode-indicator"]').innerText().catch(() => '')
const build = await page.locator('[data-testid="hybrid-build-id"]').innerText().catch(() => '')
const dashboard = /Übersicht|Welcome|Willkommen|Aufgabe starten|Demo-Modus|Verbunden/i.test(bodyText)

const report = {
  url,
  rootChildren,
  fatal,
  bootVisible,
  mode,
  build,
  dashboard,
  bodySnippet: bodyText.slice(0, 240).replace(/\n/g, ' | '),
  consoleErrors,
  pageErrors,
}

console.log(JSON.stringify(report, null, 2))

await browser.close()
await new Promise((resolve) => server.close(resolve))

const ok =
  rootChildren > 0 &&
  fatal === 0 &&
  bootVisible === 0 &&
  dashboard &&
  /Verbunden|Demo-Modus/.test(mode) &&
  pageErrors.length === 0 &&
  consoleErrors.filter((line) => !/fonts\.g/i.test(line) && !/favicon/i.test(line)).length === 0

if (!ok) {
  console.error('e2e-blackscreen FAILED')
  process.exit(1)
}
console.log('e2e-blackscreen OK (real-shaped fake backend + tokenized UI)')
process.exit(0)
