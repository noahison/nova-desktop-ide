import { Button } from '@/components/ui/Button'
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
    <div
      className={cn(
        'flex h-full min-h-48 flex-col items-center justify-center gap-4 px-6 text-center fade-in',
        className,
      )}
    >
      <p className="max-w-md whitespace-normal break-words text-sm leading-relaxed text-[var(--muted)]">
        {title}
      </p>
      <Button
        variant="subtle"
        onClick={onAction}
        className="border-[var(--border)] bg-[var(--accent-soft)] hover:border-[var(--accent)]"
      >
        {actionLabel}
      </Button>
    </div>
  )
}
