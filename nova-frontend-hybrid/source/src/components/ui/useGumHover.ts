import { useEffect, useRef, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react'
import { prefersReducedMotion } from '@/lib/chat-phases'

type GumState = { x: number; y: number; rot: number }

export type GumHoverOptions = {
  amplitude?: number
  tilt?: number
  disabled?: boolean
}

/**
 * Soft spring / "gum" follow toward the pointer. Transform-only (no layout shift).
 * Respects prefers-reduced-motion.
 */
export function useGumHover(options: GumHoverOptions = {}) {
  const { amplitude = 5, tilt = 2.5, disabled = false } = options
  const ref = useRef<HTMLElement | null>(null)
  const target = useRef<GumState>({ x: 0, y: 0, rot: 0 })
  const current = useRef<GumState>({ x: 0, y: 0, rot: 0 })
  const raf = useRef<number | null>(null)
  const reduced = useRef(false)

  useEffect(() => {
    reduced.current = prefersReducedMotion()
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => {
      reduced.current = mq.matches
      if (mq.matches) {
        target.current = { x: 0, y: 0, rot: 0 }
        current.current = { x: 0, y: 0, rot: 0 }
        apply(0, 0, 0)
      }
    }
    mq.addEventListener?.('change', onChange)
    return () => {
      mq.removeEventListener?.('change', onChange)
      if (raf.current != null) cancelAnimationFrame(raf.current)
    }
  }, [])

  function apply(x: number, y: number, rot: number) {
    const el = ref.current
    if (!el) return
    el.style.setProperty('--gum-x', x.toFixed(2))
    el.style.setProperty('--gum-y', y.toFixed(2))
    el.style.setProperty('--gum-rot', rot.toFixed(3))
  }

  function tick() {
    const c = current.current
    const t = target.current
    const k = 0.18
    c.x += (t.x - c.x) * k
    c.y += (t.y - c.y) * k
    c.rot += (t.rot - c.rot) * k
    apply(c.x, c.y, c.rot)
    const done =
      Math.abs(t.x - c.x) < 0.05 && Math.abs(t.y - c.y) < 0.05 && Math.abs(t.rot - c.rot) < 0.02
    if (!done) raf.current = requestAnimationFrame(tick)
    else raf.current = null
  }

  function ensureTick() {
    if (raf.current == null) raf.current = requestAnimationFrame(tick)
  }

  function onMouseMove(event: ReactMouseEvent<HTMLElement>) {
    if (reduced.current || disabled) return
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1
    target.current = {
      x: nx * amplitude,
      y: ny * amplitude,
      rot: nx * tilt,
    }
    ensureTick()
  }

  function onMouseLeave() {
    target.current = { x: 0, y: 0, rot: 0 }
    ensureTick()
  }

  const style = {
    '--gum-x': 0,
    '--gum-y': 0,
    '--gum-rot': 0,
  } as CSSProperties

  return {
    ref,
    style,
    className: 'gum-card',
    onMouseMove,
    onMouseLeave,
  }
}
