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
  loading,
  children,
  disabled,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant
  magnetic?: boolean
  loading?: boolean
}) {
  const { magneticHover } = useAppStore()
  const gum = magnetic ?? magneticHover
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md border px-3.5 text-sm font-medium disabled:cursor-not-allowed',
        variant !== 'primary' && 'disabled:opacity-40',
        styles[variant],
        gum ? 'magnetic-hover nova-gum' : null,
        className,
      )}
      {...props}
      onMouseMove={(event) => {
        props.onMouseMove?.(event)
        if (!gum || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
        const box = event.currentTarget.getBoundingClientRect()
        const dx = ((event.clientX - box.left) / box.width - 0.5) * 8
        const dy = ((event.clientY - box.top) / box.height - 0.5) * 6 - 3
        event.currentTarget.style.transform = `translate3d(${dx}px, ${dy}px, 0)`
      }}
      onMouseLeave={(event) => {
        props.onMouseLeave?.(event)
        event.currentTarget.style.transform = ''
      }}
      data-variant={variant}
      data-loading={loading ? 'true' : undefined}
      disabled={disabled || loading}
    >
      {loading ? (
        <span
          className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent"
          aria-hidden
        />
      ) : null}
      {children}
    </button>
  )
}
