import { chromium } from 'playwright'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const distIndex = path.resolve(process.argv[2] || '/home/ubuntu/nova-frontend-v2-hybrid/dist/index.html')
const url = pathToFileURL(distIndex).href
const errors = []
const pageErrors = []
const failedRequests = []

const browser = await chromium.launch({ headless: true })
const page = await browser.newPage()
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text())
})
page.on('pageerror', (err) => pageErrors.push(String(err)))
page.on('requestfailed', (req) => {
  // Ignore font CDN failures? No — report all; fonts might fail on file://
  failedRequests.push(`${req.failure()?.errorText || 'fail'} ${req.url()}`)
})

await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 })
await page.waitForSelector('[data-testid="app-shell"], #root', { timeout: 15000 })

const bodyText = await page.locator('body').innerText()
const mode = await page.locator('text=Demo-Modus').count().catch(() => 0)
const rootChildren = await page.locator('#root > *').count()
const title = await page.title()

// Prefer explicit demo indicator
const hasDemo = mode > 0 || /Demo-Modus|Demo mode/i.test(bodyText)
const rendered = rootChildren > 0 && bodyText.trim().length > 20

console.log(JSON.stringify({
  url,
  title,
  rendered,
  hasDemo,
  rootChildren,
  bodySnippet: bodyText.slice(0, 200).replace(/\n/g, ' | '),
  consoleErrors: errors,
  pageErrors,
  failedRequests,
}, null, 2))

await browser.close()
process.exit(rendered && hasDemo && errors.length === 0 && pageErrors.length === 0 ? 0 : 1)
