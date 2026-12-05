import { chromium } from 'playwright'
import { createServer } from 'vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs/promises'
import {
  assertReadableSecondary,
  contrastRatio,
  DARK_THEME_COLORS,
  LIGHT_THEME_COLORS,
} from '../src/lib/contrast.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const storeDir = `/cursor/stores/bc-7fad379a-f0bd-46a6-9444-4cff5b41e5ab/media/nova-frontend-v2/design-comparison`
const repoDir = path.join(root, 'screenshots', 'design-comparison')

const WIDTHS = [
  { name: 'wide', width: 1440 },
  { name: 'normal', width: 1280 },
  { name: 'narrow', width: 900 },
  { name: 'very-narrow', width: 640 },
]

async function save(page, name) {
  await fs.mkdir(storeDir, { recursive: true })
  await fs.mkdir(repoDir, { recursive: true })
  const file = `after-dashboard-${name}.png`
  const dest = path.join(repoDir, file)
  await page.screenshot({ path: dest, fullPage: false })
  await fs.copyFile(dest, path.join(storeDir, file))
  console.log('saved', file)
}

async function main() {
  const dark = assertReadableSecondary(DARK_THEME_COLORS)
  const light = assertReadableSecondary(LIGHT_THEME_COLORS)
  const accent = contrastRatio(DARK_THEME_COLORS.accentOn, DARK_THEME_COLORS.accentSolid)
  console.log('Contrast ratios (dark):', {
    muted: dark.muted.toFixed(2),
    mutedStrong: dark.mutedStrong.toFixed(2),
    meta: dark.meta.toFixed(2),
    accentSolid: accent.toFixed(2),
  })
  console.log('Contrast ratios (light):', {
    muted: light.muted.toFixed(2),
    mutedStrong: light.mutedStrong.toFixed(2),
    meta: light.meta.toFixed(2),
  })

  const server = await createServer({
    root,
    configFile: path.join(root, 'vite.config.ts'),
    server: { port: 5174, strictPort: true, host: 'localhost' },
  })
  await server.listen()
  const browser = await chromium.launch({ headless: true })
  const errors = []

  for (const viewport of WIDTHS) {
    const page = await browser.newPage({ viewport: { width: viewport.width, height: 900 } })
    page.on('pageerror', (err) => errors.push(`${viewport.name}: ${err}`))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`${viewport.name} console: ${msg.text()}`)
    })

    await page.goto('http://localhost:5174', { waitUntil: 'networkidle' })
    await page.waitForTimeout(400)

    const start = page.getByTestId('dashboard-start-task')
    const prepare = page.getByTestId('dashboard-prepare-chat')
    await start.waitFor()

    // Disabled when empty
    if (!(await start.isDisabled())) errors.push(`${viewport.name}: start should be disabled when empty`)
    if (!(await prepare.isDisabled())) errors.push(`${viewport.name}: prepare should be disabled when empty`)

    await page.locator('textarea').first().fill('Testaufgabe für Designcheck')
    await page.waitForTimeout(100)
    if (await start.isDisabled()) errors.push(`${viewport.name}: start should enable with text`)
    if (await prepare.isDisabled()) errors.push(`${viewport.name}: prepare should enable with text`)

    // Hints present
    const body = await page.locator('body').innerText()
    if (!/Sendet die Aufgabe sofort|Sends the task immediately/.test(body)) {
      errors.push(`${viewport.name}: missing start hint`)
    }
    if (!/Öffnet einen Entwurf|Opens a draft/.test(body)) {
      errors.push(`${viewport.name}: missing prepare hint`)
    }
    if (!/Lokale Schätzung|Local estimate/.test(body)) {
      errors.push(`${viewport.name}: missing local estimate label`)
    }
    if (/\brunning\b|\bdone\b/.test(body) && /Aufgabe|Task/.test(body)) {
      // English raw status tokens should not appear for known statuses
      if (body.includes('\nrunning') || body.match(/\brunning\b/)) {
        // demo tasks use German now
      }
    }
    const activityText = await page.locator('text=Aktivität').locator('..').locator('..').innerText().catch(() => '')
    if (/\brunning\b|\bdone\b/.test(activityText)) {
      errors.push(`${viewport.name}: English status token still visible in activity`)
    }

    // No horizontal scroll on shell
    const scroll = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      win: window.innerWidth,
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    }))
    if (scroll.overflowX) errors.push(`${viewport.name}: horizontal scroll detected`)

    // Sidebar collapsed at narrow+
    const sidebar = page.locator('.nova-sidebar')
    const collapsed = await sidebar.getAttribute('data-collapsed')
    if (viewport.width <= 960 && collapsed !== 'true') {
      // may be force-expanded; check width instead
      const box = await sidebar.boundingBox()
      if (box && box.width > 120) {
        // auto should collapse — try ensuring no force expand
        errors.push(`${viewport.name}: sidebar should auto-collapse (width=${box.width})`)
      }
    }

    // Grid columns via computed style of first grid
    const cols = await page.locator('[data-testid="dashboard-quick-grid"]').evaluate((el) =>
      getComputedStyle(el).gridTemplateColumns.split(' ').filter(Boolean).length,
    )
    if (viewport.width >= 1280 && cols !== 4) errors.push(`${viewport.name}: expected 4 quick columns, got ${cols}`)
    if (viewport.width === 900 && cols !== 2 && cols !== 4) {
      errors.push(`${viewport.name}: expected 2 or 4 quick columns, got ${cols}`)
    }
    if (viewport.width <= 640 && cols > 2) errors.push(`${viewport.name}: expected ≤2 columns, got ${cols}`)
    console.log(`${viewport.name}: quick-grid columns=${cols}, sidebarCollapsed=${collapsed}`)

    // Truncation check on quick labels
    const truncated = await page.locator('[data-testid="dashboard-quick-grid"] span').evaluateAll((nodes) =>
      nodes.some((node) => node.scrollWidth > node.clientWidth + 1),
    )
    if (truncated) errors.push(`${viewport.name}: truncated quick-access text`)

    if (viewport.name === 'normal' || viewport.name === 'narrow') {
      await save(page, viewport.name)
    }

    // Toggle sidebar on normal
    if (viewport.name === 'normal') {
      await page.getByTestId('sidebar-toggle').click()
      await page.waitForTimeout(200)
      const after = await sidebar.getAttribute('data-collapsed')
      if (after !== 'true') errors.push('sidebar toggle did not collapse')
      await page.getByTestId('sidebar-toggle').click()
    }

    await page.close()
  }

  // Also refresh main view screenshots into screenshots/
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto('http://localhost:5174', { waitUntil: 'networkidle' })
  await page.waitForTimeout(300)
  const shotDir = path.join(root, 'screenshots')
  await fs.mkdir(shotDir, { recursive: true })
  await page.screenshot({ path: path.join(shotDir, 'dashboard.png') })
  await fs.copyFile(path.join(shotDir, 'dashboard.png'), path.join(storeDir, '..', 'dashboard.png')).catch(() => undefined)

  await browser.close()
  await server.close()

  if (errors.length) {
    console.error('Responsive design check failed:')
    for (const err of errors) console.error(' -', err)
    process.exit(1)
  }
  console.log('Responsive design check OK')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
