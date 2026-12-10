import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const {
  computeMagnetMaxOffset,
  isSmallMagnetTarget,
  magnetOffsetFromPointer,
  MAGNET_LEAVE_EASE,
} = await import('../src/lib/subtle-magnet.ts')

describe('computeMagnetMaxOffset', () => {
  it('classifies small controls (width < 220 or height < 56)', () => {
    assert.equal(isSmallMagnetTarget(180, 36), true)
    assert.equal(isSmallMagnetTarget(300, 40), true)
    assert.equal(isSmallMagnetTarget(200, 80), true)
    assert.equal(isSmallMagnetTarget(280, 80), false)
  })

  it('keeps small offsets in the 1.5–2.5 px range', () => {
    const tiny = computeMagnetMaxOffset(40, 28)
    assert.equal(tiny.sizeClass, 'small')
    assert.ok(tiny.maxOffsetX >= 1.5 && tiny.maxOffsetX <= 2.5)
    assert.equal(tiny.maxOffsetX, tiny.maxOffsetY)

    const chip = computeMagnetMaxOffset(120, 32)
    assert.equal(chip.sizeClass, 'small')
    assert.ok(chip.maxOffsetX >= 1.5 && chip.maxOffsetX <= 2.5)
  })

  it('keeps medium cards in the 3–4 px band (~1% width, floored at 3)', () => {
    const card = computeMagnetMaxOffset(320, 96)
    assert.equal(card.sizeClass, 'medium')
    assert.equal(card.maxOffsetX, 3.2) // 1% of 320
    assert.ok(card.maxOffsetX >= 3 && card.maxOffsetX <= 4)
    assert.ok(card.maxOffsetY >= 3 && card.maxOffsetY <= 4)

    const narrowMedium = computeMagnetMaxOffset(250, 80)
    assert.equal(narrowMedium.sizeClass, 'medium')
    assert.equal(narrowMedium.maxOffsetX, 3) // 1% of 250 = 2.5 → floored to 3
    assert.equal(narrowMedium.maxOffsetY, 3)

    const wide = computeMagnetMaxOffset(600, 120)
    assert.equal(wide.maxOffsetX, 4) // 1% would be 6 → capped
    assert.equal(wide.maxOffsetY, 3) // 1% of 120 = 1.2 → floored to 3
  })

  it('maps pointer offsets within max bounds', () => {
    const max = computeMagnetMaxOffset(320, 96)
    const mid = magnetOffsetFromPointer(0, 0, max)
    assert.deepEqual(mid, { x: 0, y: 0 })
    const corner = magnetOffsetFromPointer(1, -1, max)
    assert.equal(corner.x, max.maxOffsetX)
    assert.equal(corner.y, -max.maxOffsetY)
  })

  it('documents leave easing constant', () => {
    assert.equal(MAGNET_LEAVE_EASE, 'cubic-bezier(0.22, 1, 0.36, 1)')
  })
})

describe('subtle magnet wiring', () => {
  it('Button / Tabs / Sidebar / GumCard use subtle-magnet class', () => {
    for (const rel of [
      'src/components/ui/Button.tsx',
      'src/components/ui/Tabs.tsx',
      'src/components/ui/GumCard.tsx',
      'src/components/shell/Sidebar.tsx',
      'src/components/chat/WebSearchToggle.tsx',
      'src/components/ui/MagnetButton.tsx',
    ]) {
      const source = fs.readFileSync(path.join(root, rel), 'utf8')
      assert.match(source, /useSubtleMagnetHover|subtle-magnet/, rel)
    }
  })

  it('CSS disables magnet under prefers-reduced-motion', () => {
    const css = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8')
    assert.match(css, /\.subtle-magnet/)
    assert.match(css, /prefers-reduced-motion:\s*reduce/)
    assert.match(css, /transform:\s*none\s*!important/)
  })
})
