import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type Ref,
} from 'react'
import { cn } from '@/lib/cn'
import { useGumHover } from '@/components/ui/useGumHover'

type Common = {
  amplitude?: number
  tilt?: number
  children?: ReactNode
  className?: string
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
 * Interactive selection card with a soft spring / "gum" follow toward the pointer.
 * Use `as="div"` when the card wraps nested buttons (e.g. model option cards).
 */
export function GumCard(props: GumCardProps) {
  const amplitude = props.amplitude ?? 5
  const tilt = props.tilt ?? 2.5
  const as = props.as ?? 'button'
  const disabled = as === 'button' ? Boolean((props as GumButtonProps).disabled) : false
  const gum = useGumHover({ amplitude, tilt, disabled })

  if (as === 'div') {
    const { amplitude: _a, tilt: _t, as: _as, className, children, style, onMouseMove, onMouseLeave, ...rest } =
      props as GumDivProps
    return (
      <div
        {...rest}
        ref={gum.ref as Ref<HTMLDivElement>}
        className={cn(gum.className, className)}
        style={{ ...gum.style, ...style } as CSSProperties}
        onMouseMove={(event: ReactMouseEvent<HTMLDivElement>) => {
          gum.onMouseMove(event)
          onMouseMove?.(event)
        }}
        onMouseLeave={(event: ReactMouseEvent<HTMLDivElement>) => {
          gum.onMouseLeave()
          onMouseLeave?.(event)
        }}
      >
        {children}
      </div>
    )
  }

  const {
    amplitude: _a,
    tilt: _t,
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
      ref={gum.ref as Ref<HTMLButtonElement>}
      type={type ?? 'button'}
      className={cn(gum.className, className)}
      style={{ ...gum.style, ...style } as CSSProperties}
      onMouseMove={(event: ReactMouseEvent<HTMLButtonElement>) => {
        gum.onMouseMove(event)
        onMouseMove?.(event)
      }}
      onMouseLeave={(event: ReactMouseEvent<HTMLButtonElement>) => {
        gum.onMouseLeave()
        onMouseLeave?.(event)
      }}
    >
      {children}
    </button>
  )
}
