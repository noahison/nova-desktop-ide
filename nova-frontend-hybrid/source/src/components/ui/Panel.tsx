import { cn } from '@/lib/cn'

export function Panel({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('rounded-lg border border-[var(--border)] bg-[var(--panel)]', className)}>
      {children}
    </div>
  )
}
