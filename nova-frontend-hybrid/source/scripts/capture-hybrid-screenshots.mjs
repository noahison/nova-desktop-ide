/**
 * High-res print screenshots for the v2-hybrid variant.
 * Viewport 1440×900 @ deviceScaleFactor 2 → 2880×1800 PNGs (narrow: 900×900 → 1800×1800).
 *
 * Usage: npm run screenshots:hybrid
 * Starts Vite on :5174 if needed, writes screenshots-v2-hybrid/, then stops its own server.
 */
import { chromium } from 'playwright'
import { createServer } from 'vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs/promises'
import http from 'node:http'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'screenshots-v2-hybrid')
const storeDir =
  '/cursor/stores/bc-7fad379a-f0bd-46a6-9444-4cff5b41e5ab/media/nova-frontend-v2/screenshots-v2-hybrid'
const BASE = 'http://localhost:5174'

const FILES = [
  '01-dashboard-leer.png',
  '02-dashboard-eingabe-aktiv.png',
  '03-chat-und-aufgaben.png',
  '04-code-agent-workbench.png',
  '05-modelle.png',
  '06-einstellungen.png',
  '07-befehlssuche-cmd-k.png',
  '08-dashboard-schmal.png',
]

async function portOpen(port) {
  return new Promise((resolve) => {
    const req = http.get({ hostname: 'localhost', port, path: '/', timeout: 800 }, (res) => {
      res.resume()
      resolve(true)
    })
    req.on('error', () => resolve(false))
    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })
  })
}

async function settle(page, ms = 450) {
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready
  })
  await page.waitForTimeout(ms)
  // Let CSS transitions finish
  await page.waitForTimeout(200)
}

async function injectPrintCss(page) {
  await page.addStyleTag({
    content: `
      *, *::before, *::after {
        caret-color: transparent !important;
        animation-duration: 0.01ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.01ms !important;
      }
      textarea, input { caret-color: transparent !important; }
    `,
  })
}

async function gotoFresh(page, url = BASE) {
  await page.goto(url, { waitUntil: 'networkidle' })
  await page.evaluate(() => {
    localStorage.setItem('nova.theme', 'dark')
    localStorage.setItem('nova.locale', 'de')
    localStorage.removeItem('nova.compact')
  })
  await page.goto(url, { waitUntil: 'networkidle' })
  await injectPrintCss(page)
  await settle(page, 600)
}

async function nav(page, label) {
  await page.getByRole('button', { name: label, exact: true }).first().click()
  await settle(page, 500)
}

async function shot(page, name) {
  const dest = path.join(outDir, name)
  await page.screenshot({ path: dest, fullPage: false, type: 'png' })
  await fs.mkdir(storeDir, { recursive: true }).catch(() => undefined)
  try {
    await fs.copyFile(dest, path.join(storeDir, name))
  } catch {
    /* store optional */
  }
  const box = page.viewportSize()
  console.log(`saved ${name} (viewport ${box?.width}x${box?.height} @ dsf ${page.viewportSize() ? 2 : '?'})`)
}

async function ensureCodeWorkbench(page) {
  await nav(page, 'Code-Agent')
  const filesTab = page.getByRole('button', { name: 'Dateien', exact: true })
  if (await filesTab.count()) await filesTab.first().click()
  await settle(page, 300)

  // Open several files so editor tabs are populated
  for (const name of ['src/App.tsx', 'src/main.tsx', 'package.json']) {
    const btn = page.getByRole('button', { name, exact: true })
    if (await btn.count()) {
      await btn.first().click()
      await settle(page, 250)
    }
  }

  // Visit Git so diffs are loaded, then return to Dateien —
  // statusbar keeps branch + change count visible alongside tree/tabs.
  const gitTab = page.getByRole('button', { name: 'Git', exact: true })
  if (await gitTab.count()) {
    await gitTab.first().click()
    await settle(page, 400)
    const changed = page.locator('button').filter({ hasText: /src\/App\.tsx|src\/index\.css/ }).first()
    if (await changed.count()) await changed.click()
    await settle(page, 300)
    if (await filesTab.count()) await filesTab.first().click()
    await settle(page, 350)
    // Re-select App.tsx as active tab
    const appTab = page.getByRole('button', { name: 'App.tsx' })
    if (await appTab.count()) await appTab.first().click()
    await settle(page, 250)
  }
}

async function ensureChatWithMessages(page) {
  await nav(page, 'Chat & Aufgaben')
  // Prefer existing demo chat with history
  const refactor = page.getByRole('button', { name: /Refactor AppShell/i })
  if (await refactor.count()) {
    await refactor.first().click()
  } else {
    const anyChat = page.locator('.chat-list-panel button').first()
    if (await anyChat.count()) await anyChat.click()
  }
  await settle(page, 500)
  // Ensure Neuer Chat button is visible in header
  await page.getByRole('button', { name: 'Neuer Chat' }).first().waitFor({ state: 'visible' })
}

async function main() {
  await fs.mkdir(outDir, { recursive: true })
  await fs.mkdir(storeDir, { recursive: true }).catch(() => undefined)

  let server = null
  let ownedServer = false
  if (!(await portOpen(5174))) {
    server = await createServer({
      root,
      configFile: path.join(root, 'vite.config.ts'),
      server: { port: 5174, strictPort: true, host: 'localhost' },
    })
    await server.listen()
    ownedServer = true
    console.log('Started Vite on :5174')
  } else {
    console.log('Using existing server on :5174')
  }

  const browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  })
  const page = await context.newPage()

  try {
    // 01 — empty dashboard
    await gotoFresh(page)
    await nav(page, 'Übersicht')
    await page.locator('textarea').first().fill('')
    await settle(page, 400)
    await shot(page, '01-dashboard-leer.png')

    // 02 — active input
    await page.locator('textarea').first().fill('Sidebar kompakter machen und Kontrast der Metadaten erhöhen')
    await settle(page, 350)
    await shot(page, '02-dashboard-eingabe-aktiv.png')

    // 03 — chat
    await ensureChatWithMessages(page)
    await shot(page, '03-chat-und-aufgaben.png')

    // 04 — code agent
    await ensureCodeWorkbench(page)
    await shot(page, '04-code-agent-workbench.png')

    // 05 — models
    await nav(page, 'Modelle')
    await settle(page, 500)
    await shot(page, '05-modelle.png')

    // 06 — settings
    await nav(page, 'Einstellungen')
    await settle(page, 500)
    await shot(page, '06-einstellungen.png')

    // 07 — command palette
    await nav(page, 'Übersicht')
    await settle(page, 300)
    await page.keyboard.press('Control+K')
    await settle(page, 400)
    const paletteText = await page.locator('body').innerText()
    if (/\bVIEWS\b/.test(paletteText)) {
      throw new Error('Command palette still shows redundant VIEWS label')
    }
    await shot(page, '07-befehlssuche-cmd-k.png')
    await page.keyboard.press('Escape')
    await settle(page, 200)

    // 08 — narrow dashboard
    await page.setViewportSize({ width: 900, height: 900 })
    await gotoFresh(page)
    await nav(page, 'Übersicht')
    await settle(page, 600)
    // Sidebar should auto-collapse at ≤960
    const collapsed = await page.locator('.nova-sidebar').getAttribute('data-collapsed')
    if (collapsed !== 'true') {
      console.warn('warn: sidebar data-collapsed is', collapsed, '— forcing toggle')
      await page.getByTestId('sidebar-toggle').click()
      await settle(page, 300)
    }
    await shot(page, '08-dashboard-schmal.png')
  } finally {
    await browser.close()
    if (ownedServer && server) {
      await server.close()
      console.log('Stopped owned Vite server')
    }
  }

  // Verify all files exist and report dimensions via file sizes
  for (const file of FILES) {
    const full = path.join(outDir, file)
    const st = await fs.stat(full)
    if (st.size < 10_000) throw new Error(`${file} looks too small (${st.size} bytes)`)
  }
  console.log(`All ${FILES.length} screenshots written to ${outDir}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
