import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  assertReadableSecondary,
  contrastRatio,
  DARK_THEME_COLORS,
  LIGHT_THEME_COLORS,
} from '../src/lib/contrast.ts'
import { statusI18nKey } from '../src/lib/status-label.ts'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

describe('contrast tokens', () => {
  it('dark secondary text meets WCAG AA 4.5:1', () => {
    const ratios = assertReadableSecondary(DARK_THEME_COLORS, 4.5)
    console.log(
      'dark contrast — muted:',
      ratios.muted.toFixed(2),
      'mutedStrong:',
      ratios.mutedStrong.toFixed(2),
      'meta:',
      ratios.meta.toFixed(2),
    )
    assert.ok(ratios.muted >= 4.5)
    assert.ok(ratios.mutedStrong >= 4.5)
    assert.ok(ratios.meta >= 4.5)
  })

  it('light secondary text meets WCAG AA 4.5:1', () => {
    const ratios = assertReadableSecondary(LIGHT_THEME_COLORS, 4.5)
    console.log(
      'light contrast — muted:',
      ratios.muted.toFixed(2),
      'mutedStrong:',
      ratios.mutedStrong.toFixed(2),
      'meta:',
      ratios.meta.toFixed(2),
    )
    assert.ok(ratios.muted >= 4.5)
  })

  it('primary accent solid has strong text contrast', () => {
    const ratio = contrastRatio(DARK_THEME_COLORS.accentOn, DARK_THEME_COLORS.accentSolid)
    console.log('accent solid contrast:', ratio.toFixed(2))
    assert.ok(ratio >= 4.5)
  })
})

describe('status labels', () => {
  it('maps English status tokens to i18n keys', () => {
    assert.equal(statusI18nKey('running'), 'status.running')
    assert.equal(statusI18nKey('done'), 'status.done')
    assert.equal(statusI18nKey('ok'), 'status.ok')
    assert.equal(statusI18nKey('unknown-thing'), null)
  })
})

describe('dashboard markup contracts', () => {
  it('uses container-query card grids and start action test ids', () => {
    const source = fs.readFileSync(path.join(root, 'src/views/dashboard/DashboardView.tsx'), 'utf8')
    assert.match(source, /dashboard-card-grid/)
    assert.match(source, /dashboard-start-task/)
    assert.match(source, /dashboard-prepare-chat/)
    assert.match(source, /startTaskHint/)
    assert.match(source, /prepareChatHint/)
    assert.match(source, /localEstimate/)
    assert.doesNotMatch(source, /t\('dashboard\.today'\).*kpi/i)
  })

  it('sidebar exposes collapse toggle', () => {
    const source = fs.readFileSync(path.join(root, 'src/components/shell/Sidebar.tsx'), 'utf8')
    assert.match(source, /sidebar-toggle/)
    assert.match(source, /toggleSidebarCollapsed/)
    assert.match(source, /data-collapsed/)
  })

  it('CSS defines container-query card grid for 4→2→1 wrapping', () => {
    const css = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8')
    assert.match(css, /dashboard-card-grid/)
    assert.match(css, /@container dashboard \(min-width: 24rem\)/)
    assert.match(css, /@container dashboard \(min-width: 40rem\)/)
    assert.match(css, /repeat\(4, minmax\(0, 1fr\)\)/)
    assert.match(css, /--meta:/)
  })

  it('primary button uses solid accent tokens', () => {
    const source = fs.readFileSync(path.join(root, 'src/components/ui/Button.tsx'), 'utf8')
    assert.match(source, /accent-solid/)
    assert.match(source, /variant === 'primary'|variant\?: Variant/)
    assert.match(source, /secondary/)
  })
})
