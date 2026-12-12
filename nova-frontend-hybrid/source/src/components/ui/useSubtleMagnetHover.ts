import { useEffect, useRef, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react'
import { prefersReducedMotion } from '@/lib/chat-phases'
import {
  computeMagnetMaxOffset,
  magnetOffsetFromPointer,
  MAGNET_LEAVE_EASE,
  MAGNET_LEAVE_MS,
} from '@/lib/subtle-magnet'

export type SubtleMagnetOptions = {
  disabled?: boolean
}

type Point = { x: number; y: number }

/**
 * Subtle size-aware magnet hover: small controls ~1.5–2.5px, cards ≤4px / 1% width.
 * Transform-only. Leave snaps back with cubic-bezier(0.22, 1, 0.36, 1).
 * Respects prefers-reduced-motion (no movement).
 */
export function useSubtleMagnetHover(options: SubtleMagnetOptions = {}) {
  const { disabled = false } = options
  const ref = useRef<HTMLElement | null>(null)
  const target = useRef<Point>({ x: 0, y: 0 })
  const current = useRef<Point>({ x: 0, y: 0 })
  const raf = useRef<number | null>(null)
  const reduced = useRef(false)
  const leaving = useRef(false)
  const leaveTimer = useRef<number | null>(null)

  useEffect(() => {
    reduced.current = prefersReducedMotion()
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => {
      reduced.current = mq.matches
      if (mq.matches) {
        stopRaf()
        target.current = { x: 0, y: 0 }
        current.current = { x: 0, y: 0 }
        apply(0, 0, false)
      }
    }
    mq.addEventListener?.('change', onChange)
    return () => {
      mq.removeEventListener?.('change', onChange)
      stopRaf()
      if (leaveTimer.current != null) window.clearTimeout(leaveTimer.current)
    }
  }, [])

  function stopRaf() {
    if (raf.current != null) {
      cancelAnimationFrame(raf.current)
      raf.current = null
    }
  }

  function apply(x: number, y: number, isLeaving: boolean) {
    const el = ref.current
    if (!el) return
    el.style.setProperty('--magnet-x', `${x.toFixed(2)}px`)
    el.style.setProperty('--magnet-y', `${y.toFixed(2)}px`)
    if (isLeaving) {
      el.dataset.magnetLeaving = 'true'
      el.style.transition = `transform ${MAGNET_LEAVE_MS}ms ${MAGNET_LEAVE_EASE}`
    } else {
      delete el.dataset.magnetLeaving
      el.style.transition = 'none'
    }
  }

  function tick() {
    if (leaving.current) {
      raf.current = null
      return
    }
    const c = current.current
    const t = target.current
    // Soft follow while hovering (resistance / gum).
    const k = 0.22
    c.x += (t.x - c.x) * k
    c.y += (t.y - c.y) * k
    apply(c.x, c.y, false)
    const done = Math.abs(t.x - c.x) < 0.04 && Math.abs(t.y - c.y) < 0.04
    if (!done) raf.current = requestAnimationFrame(tick)
    else {
      c.x = t.x
      c.y = t.y
      apply(c.x, c.y, false)
      raf.current = null
    }
  }

  function ensureTick() {
    if (raf.current == null && !leaving.current) raf.current = requestAnimationFrame(tick)
  }

  function onMouseMove(event: ReactMouseEvent<HTMLElement>) {
    if (reduced.current || disabled) return
    const el = ref.current
    if (!el) return

    if (leaving.current) {
      leaving.current = false
      if (leaveTimer.current != null) {
        window.clearTimeout(leaveTimer.current)
        leaveTimer.current = null
      }
    }

    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const max = computeMagnetMaxOffset(rect.width, rect.height)
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1
    target.current = magnetOffsetFromPointer(nx, ny, max)
    ensureTick()
  }

  function onMouseLeave() {
    if (reduced.current || disabled) return
    stopRaf()
    leaving.current = true
    target.current = { x: 0, y: 0 }
    current.current = { x: 0, y: 0 }
    apply(0, 0, true)
    if (leaveTimer.current != null) window.clearTimeout(leaveTimer.current)
    leaveTimer.current = window.setTimeout(() => {
      leaving.current = false
      const el = ref.current
      if (el) {
        delete el.dataset.magnetLeaving
        el.style.transition = 'none'
      }
      leaveTimer.current = null
    }, MAGNET_LEAVE_MS + 40)
  }

  const style = {
    '--magnet-x': '0px',
    '--magnet-y': '0px',
  } as CSSProperties

  return {
    ref,
    style,
    className: 'subtle-magnet',
    onMouseMove,
    onMouseLeave,
  }
}

/** @deprecated Use useSubtleMagnetHover — kept as alias for older GumCard imports. */
export const useGumHover = useSubtleMagnetHover
