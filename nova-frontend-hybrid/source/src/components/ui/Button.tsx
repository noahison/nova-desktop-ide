import { cn } from '@/lib/cn'
import { useAppStore } from '@/stores/app-store'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle'

const styles: Record<Variant, string> = {
  primary:
    'bg-[var(--accent-solid)] text-[var(--accent-on)] border-transparent shadow-sm hover:bg-[var(--accent-solid-hover)] disabled:bg-[var(--accent-solid-disabled)] disabled:text-[var(--meta)] disabled:opacity-100 disabled:border-[var(--border)]',
  secondary:
    'bg-[var(--elevated)] text-[var(--fg)] border-[var(--border)] hover:border-white/25 disabled:text-[var(--meta)] disabled:opacity-55',
  ghost: 'bg-transparent text-[var(--muted)] border-transparent hover:bg-[var(--elevated)] hover:text-[var(--fg)]',
  danger: 'bg-red-500/10 text-red-300 border-red-500/30 hover:border-red-400',
  subtle: 'bg-[var(--elevated)] text-[var(--fg)] border-[var(--border)] hover:border-white/20',
}

export function Button({
  variant = 'subtle',
  className,
  magnetic,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; magnetic?: boolean }) {
  const { magneticHover } = useAppStore()
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border px-3.5 text-sm font-medium transition-all duration-150 disabled:cursor-not-allowed',
        variant !== 'primary' && 'disabled:opacity-40',
        styles[variant],
        (magnetic ?? magneticHover) && variant === 'primary' ? 'magnetic-hover' : null,
        className,
      )}
      data-variant={variant}
      {...props}
    />
  )
}
