import { cn } from '@/lib/cn'

export function EmptyState({
  title,
  actionLabel,
  onAction,
  className,
}: {
  title: string
  actionLabel: string
  onAction: () => void
  className?: string
}) {
  return (
    <div className={cn('flex h-full min-h-48 flex-col items-center justify-center gap-4 px-6 text-center fade-in', className)}>
      <p className="max-w-md text-sm leading-relaxed text-[var(--muted)] whitespace-normal break-words">
        {title}
      </p>
      <button
        type="button"
        onClick={onAction}
        className="magnetic-hover rounded-md border border-[var(--border)] bg-[var(--accent-soft)] px-4 py-2 text-sm font-medium text-[var(--fg)] transition-colors hover:border-[var(--accent)]"
      >
        {actionLabel}
      </button>
    </div>
  )
}
