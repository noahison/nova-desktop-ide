import { HelpCircle } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { cn } from '@/lib/cn'

export function InfoPopover({
  label,
  children,
  className,
}: {
  label: string
  children: React.ReactNode
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDoc = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  return (
    <div className={cn('relative inline-flex', className)} ref={ref}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[var(--muted)] transition-colors duration-150 hover:bg-[var(--elevated)] hover:text-[var(--fg)]"
        onClick={() => setOpen((v) => !v)}
        onMouseEnter={() => setOpen(true)}
        onFocus={() => setOpen(true)}
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      {open ? (
        <div
          id={id}
          role="tooltip"
          className="absolute left-0 top-6 z-40 w-64 rounded-md border border-[var(--border)] bg-[var(--panel)] p-3 text-sm leading-relaxed text-[var(--muted-strong)] shadow-xl fade-in"
        >
          {children}
        </div>
      ) : null}
    </div>
  )
}
