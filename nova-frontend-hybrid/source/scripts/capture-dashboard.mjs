import { chromium } from 'playwright'
import { createServer } from 'vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs/promises'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const label = process.argv[2] || 'before'
const storeDir = `/cursor/stores/bc-7fad379a-f0bd-46a6-9444-4cff5b41e5ab/media/nova-frontend-v2/design-comparison`
const repoDir = path.join(root, 'screenshots', 'design-comparison')

async function save(page, name) {
  await fs.mkdir(storeDir, { recursive: true })
  await fs.mkdir(repoDir, { recursive: true })
  const file = `${label}-dashboard-${name}.png`
  const dest = path.join(repoDir, file)
  await page.screenshot({ path: dest, fullPage: false })
  await fs.copyFile(dest, path.join(storeDir, file))
  console.log('saved', file)
}

async function main() {
  const server = await createServer({
    root,
    configFile: path.join(root, 'vite.config.ts'),
    server: { port: 5174, strictPort: true, host: 'localhost' },
  })
  await server.listen()
  const browser = await chromium.launch({ headless: true })

  for (const [name, width] of [
    ['normal', 1280],
    ['narrow', 720],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto('http://localhost:5174', { waitUntil: 'networkidle' })
    await page.waitForTimeout(500)
    await page.getByRole('button', { name: 'Übersicht', exact: true }).first().click().catch(() => undefined)
    await page.waitForTimeout(300)
    await save(page, name)
    await page.close()
  }

  await browser.close()
  await server.close()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
