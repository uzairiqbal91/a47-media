import { cn } from '@/lib/utils'

type Props = {
  children: React.ReactNode
  eyebrow?: string
  className?: string
  as?: 'h1' | 'h2' | 'h3'
  id?: string
}

// Section H2 with optional eyebrow label and a thin top rule.
export function SectionHeading({
  children,
  eyebrow,
  className,
  as: As = 'h2',
  id,
}: Props) {
  const sizeClasses =
    As === 'h1'
      ? 'text-4xl leading-[1.05] sm:text-5xl md:text-6xl lg:text-[68px]'
      : As === 'h2'
        ? 'text-3xl leading-[1.1] sm:text-4xl md:text-[44px]'
        : 'text-2xl leading-[1.15] md:text-3xl'

  return (
    <div className={cn('flex flex-col gap-4', className)}>
      {eyebrow && (
        <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.2em] text-editorial-rust">
          {eyebrow}
        </p>
      )}
      <As
        id={id}
        className={cn(
          'font-editorial-serif font-medium tracking-[-0.01em] text-editorial-ink',
          sizeClasses,
        )}
      >
        {children}
      </As>
    </div>
  )
}
