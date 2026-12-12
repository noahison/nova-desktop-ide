import { chromium } from 'playwright'
import { createServer } from 'vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs/promises'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const screenshotDir = path.join(root, 'screenshots')
const storeMedia = '/cursor/stores/bc-7fad379a-f0bd-46a6-9444-4cff5b41e5ab/media/nova-frontend-v2'

const VIEWS = [
  { id: 'dashboard', label: 'Übersicht', shot: 'dashboard' },
  { id: 'chat', label: 'Chat & Aufgaben', shot: 'chat' },
  { id: 'code', label: 'Code-Agent', shot: 'code' },
  { id: 'models', label: 'Modelle', shot: 'models' },
  { id: 'dictation', label: 'Diktat', shot: 'dictation' },
  { id: 'knowledge', label: 'Wissen', shot: 'knowledge' },
  { id: 'pulse', label: 'Wochenimpuls', shot: 'pulse' },
  { id: 'settings', label: 'Einstellungen', shot: 'settings' },
]

async function saveShot(page, name) {
  await fs.mkdir(screenshotDir, { recursive: true })
  await fs.mkdir(storeMedia, { recursive: true }).catch(() => undefined)
  const file = `${name}.png`
  const dest = path.join(screenshotDir, file)
  await page.screenshot({ path: dest, fullPage: false })
  try {
    await fs.copyFile(dest, path.join(storeMedia, file))
  } catch {
    /* store may be unavailable */
  }
}

async function clickIfPresent(locator) {
  if ((await locator.count()) > 0) {
    await locator.first().click()
    return true
  }
  return false
}

async function main() {
  const server = await createServer({
    root,
    configFile: path.join(root, 'vite.config.ts'),
    server: { port: 5174, strictPort: true, host: 'localhost' },
  })
  await server.listen()

  const browser = await chromium.launch({ headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', (err) => errors.push(String(err)))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })

  await page.goto('http://localhost:5174', { waitUntil: 'networkidle' })
  await page.waitForTimeout(500)

  // Demo mode indicator should be visible
  if (!(await page.getByText('Demo-Modus').count())) {
    errors.push('Demo mode indicator missing')
  }

  for (const view of VIEWS) {
    await page.getByRole('button', { name: view.label, exact: true }).first().click()
    await page.waitForTimeout(280)
    await saveShot(page, view.shot)

    if (view.id === 'chat') {
      await page.getByRole('button', { name: 'Neuer Chat' }).first().click()
      await page.waitForTimeout(250)
      await page.locator('#nova-chat-input').fill('Erklär den Demo-Modus')
      await page.getByRole('button', { name: 'Senden' }).first().click()
      // Optimistic user bubble + working phases (~1.7s mock latency) then streamed answer
      await page.waitForTimeout(2800)
      await saveShot(page, 'chat-streaming')
    }

    if (view.id === 'code') {
      await clickIfPresent(page.getByRole('button', { name: 'Dateien' }))
      await clickIfPresent(page.getByRole('button', { name: 'src/App.tsx' }))
      await page.waitForTimeout(150)
      await clickIfPresent(page.getByRole('button', { name: 'Git' }))
      await page.waitForTimeout(150)
      await clickIfPresent(page.getByRole('button', { name: 'src/App.tsx' }))
      await clickIfPresent(page.getByRole('button', { name: 'Terminal' }))
      await clickIfPresent(page.getByRole('button', { name: 'pnpm test' }))
      await page.waitForTimeout(300)
      await saveShot(page, 'code-terminal')
    }

    if (view.id === 'models') {
      await clickIfPresent(page.getByRole('button', { name: 'Engine' }))
      await page.waitForTimeout(120)
      await clickIfPresent(page.getByRole('button', { name: 'Cloud-Anbieter' }))
      await page.waitForTimeout(120)
      await clickIfPresent(page.getByRole('button', { name: 'Modell-Bibliothek' }))
    }

    if (view.id === 'dictation') {
      await clickIfPresent(page.getByRole('button', { name: 'Overlay' }))
      await page.waitForTimeout(120)
      await clickIfPresent(page.getByRole('button', { name: 'Hört zu…' }))
      await page.waitForTimeout(500)
    }

    if (view.id === 'knowledge') {
      await clickIfPresent(page.getByRole('button', { name: 'Prompt Studio' }))
      await page.waitForTimeout(120)
      await clickIfPresent(page.getByRole('button', { name: 'Skills' }))
      await clickIfPresent(page.getByRole('button', { name: 'Policies' }))
      await clickIfPresent(page.getByRole('button', { name: 'Knowledge Hub' }))
    }

    if (view.id === 'pulse') {
      await clickIfPresent(page.getByRole('button', { name: 'Automation' }))
      await page.waitForTimeout(120)
      await clickIfPresent(page.getByRole('button', { name: 'Briefing' }))
    }

    if (view.id === 'settings') {
      for (const cat of [
        'Erscheinungsbild',
        'Agenten & Harness',
        'Lokale & Cloud-Modelle',
        'Sicherheit & Policies',
        'Allgemein & Workspace',
      ]) {
        await clickIfPresent(page.getByRole('button', { name: cat, exact: true }))
        await page.waitForTimeout(80)
      }
    }
  }

  await page.keyboard.press('Control+K')
  await page.waitForTimeout(350)
  const paletteText = await page.locator('body').innerText()
  if (/\bVIEWS\b/.test(paletteText)) {
    errors.push('Command palette still shows redundant VIEWS label')
  }
  await saveShot(page, 'command-palette')
  // Navigate via palette
  await page.keyboard.type('Pulse')
  await page.waitForTimeout(150)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(250)

  await browser.close()
  await server.close()

  if (errors.length) {
    console.error('Audit failed with console/page errors:')
    for (const err of errors) console.error(' -', err)
    process.exit(1)
  }
  console.log('Demo audit OK — all views + palette exercised, screenshots updated.')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
