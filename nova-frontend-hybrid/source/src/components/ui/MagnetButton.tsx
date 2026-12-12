import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type Ref,
} from 'react'
import { cn } from '@/lib/cn'
import { useSubtleMagnetHover } from '@/components/ui/useSubtleMagnetHover'

/** Lightweight button with size-aware subtle magnet hover (disabled = no effect). */
export function MagnetButton({
  className,
  disabled,
  style,
  onMouseMove,
  onMouseLeave,
  type,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  const magnet = useSubtleMagnetHover({ disabled: Boolean(disabled) })
  return (
    <button
      {...rest}
      ref={magnet.ref as Ref<HTMLButtonElement>}
      type={type ?? 'button'}
      disabled={disabled}
      className={cn(magnet.className, className)}
      style={{ ...magnet.style, ...style } as CSSProperties}
      onMouseMove={(event: ReactMouseEvent<HTMLButtonElement>) => {
        magnet.onMouseMove(event)
        onMouseMove?.(event)
      }}
      onMouseLeave={(event: ReactMouseEvent<HTMLButtonElement>) => {
        magnet.onMouseLeave()
        onMouseLeave?.(event)
      }}
    >
      {children}
    </button>
  )
}
