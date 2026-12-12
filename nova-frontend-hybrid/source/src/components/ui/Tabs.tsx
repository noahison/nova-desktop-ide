import type { CSSProperties, MouseEvent as ReactMouseEvent, Ref } from 'react'
import { cn } from '@/lib/cn'
import { useSubtleMagnetHover } from '@/components/ui/useSubtleMagnetHover'

export function Tabs<T extends string>({
  value,
  onChange,
  items,
  className,
}: {
  value: T
  onChange: (value: T) => void
  items: { id: T; label: string }[]
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap gap-1 border-b border-[var(--border)]', className)}>
      {items.map((item) => (
        <TabButton
          key={item.id}
          active={value === item.id}
          label={item.label}
          onClick={() => onChange(item.id)}
        />
      ))}
    </div>
  )
}

function TabButton({
  active,
  label,
  onClick,
}: {
  active: boolean
  label: string
  onClick: () => void
}) {
  const magnet = useSubtleMagnetHover()
  return (
    <button
      type="button"
      ref={magnet.ref as Ref<HTMLButtonElement>}
      onClick={onClick}
      className={cn(
        magnet.className,
        'relative px-3 py-2 text-sm transition-colors duration-150',
        active ? 'text-[var(--fg)]' : 'text-[var(--muted)] hover:text-[var(--fg)]',
      )}
      style={magnet.style as CSSProperties}
      onMouseMove={(event: ReactMouseEvent<HTMLButtonElement>) => magnet.onMouseMove(event)}
      onMouseLeave={() => magnet.onMouseLeave()}
    >
      {label}
      {active ? <span className="absolute inset-x-2 -bottom-px h-px bg-[var(--accent)]" /> : null}
    </button>
  )
}
