import { cn } from '@/lib/cn'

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
        <button
          key={item.id}
          type="button"
          onClick={() => onChange(item.id)}
          className={cn(
            'relative px-3 py-2 text-sm transition-colors duration-150',
            value === item.id ? 'text-[var(--fg)]' : 'text-[var(--muted)] hover:text-[var(--fg)]',
          )}
        >
          {item.label}
          {value === item.id ? (
            <span className="absolute inset-x-2 -bottom-px h-px bg-[var(--accent)]" />
          ) : null}
        </button>
      ))}
    </div>
  )
}
