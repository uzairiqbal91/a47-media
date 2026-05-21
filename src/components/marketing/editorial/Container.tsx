import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

type Props = {
  children: ReactNode
  className?: string
  size?: 'narrow' | 'default' | 'wide'
  as?: 'div' | 'section' | 'article' | 'header' | 'footer'
}

const SIZES = {
  narrow: 'max-w-3xl',
  default: 'max-w-5xl',
  wide: 'max-w-6xl',
} as const

export function Container({ children, className, size = 'default', as: As = 'div' }: Props) {
  return (
    <As className={cn('mx-auto w-full px-6 sm:px-8 lg:px-10', SIZES[size], className)}>
      {children}
    </As>
  )
}

type SectionProps = {
  children: ReactNode
  className?: string
  /** Vertical padding rhythm. Default ~96px desktop / 64px mobile per §5.6. */
  spacing?: 'sm' | 'md' | 'lg'
  /** Off-white callout background, used for emphasized full-width sections. */
  callout?: boolean
  ariaLabelledby?: string
  id?: string
}

// Mobile rhythm tightened (desktop unchanged) to cut the long phone scroll.
const SPACING = {
  sm: 'py-12 md:py-20',
  md: 'py-14 md:py-24',
  lg: 'py-16 md:py-32',
} as const

export function Section({
  children,
  className,
  spacing = 'md',
  callout = false,
  ariaLabelledby,
  id,
}: SectionProps) {
  return (
    <section
      id={id}
      aria-labelledby={ariaLabelledby}
      className={cn(SPACING[spacing], callout && 'bg-editorial-callout', className)}
    >
      {children}
    </section>
  )
}
