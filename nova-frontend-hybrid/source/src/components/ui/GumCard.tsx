import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type Ref,
} from 'react'
import { cn } from '@/lib/cn'
import { useSubtleMagnetHover } from '@/components/ui/useSubtleMagnetHover'

type Common = {
  children?: ReactNode
  className?: string
  /** Disable magnet follow (also auto when button disabled). */
  magnetDisabled?: boolean
}

type GumButtonProps = Common &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children'> & {
    as?: 'button'
  }

type GumDivProps = Common &
  Omit<HTMLAttributes<HTMLDivElement>, 'className' | 'children'> & {
    as: 'div'
  }

export type GumCardProps = GumButtonProps | GumDivProps

/**
 * Interactive surface with size-aware subtle magnet hover.
 * Use `as="div"` when the card wraps nested buttons (e.g. model option cards).
 */
export function GumCard(props: GumCardProps) {
  const as = props.as ?? 'button'
  const magnetDisabled =
    Boolean(props.magnetDisabled) ||
    (as === 'button' ? Boolean((props as GumButtonProps).disabled) : false)
  const magnet = useSubtleMagnetHover({ disabled: magnetDisabled })

  if (as === 'div') {
    const {
      magnetDisabled: _m,
      as: _as,
      className,
      children,
      style,
      onMouseMove,
      onMouseLeave,
      ...rest
    } = props as GumDivProps
    return (
      <div
        {...rest}
        ref={magnet.ref as Ref<HTMLDivElement>}
        className={cn(magnet.className, className)}
        style={{ ...magnet.style, ...style } as CSSProperties}
        onMouseMove={(event: ReactMouseEvent<HTMLDivElement>) => {
          magnet.onMouseMove(event)
          onMouseMove?.(event)
        }}
        onMouseLeave={(event: ReactMouseEvent<HTMLDivElement>) => {
          magnet.onMouseLeave()
          onMouseLeave?.(event)
        }}
      >
        {children}
      </div>
    )
  }

  const {
    magnetDisabled: _m,
    as: _as,
    className,
    children,
    style,
    onMouseMove,
    onMouseLeave,
    type,
    ...rest
  } = props as GumButtonProps
  return (
    <button
      {...rest}
      ref={magnet.ref as Ref<HTMLButtonElement>}
      type={type ?? 'button'}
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
