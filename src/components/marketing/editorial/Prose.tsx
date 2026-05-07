import { cn } from '@/lib/utils'

type Props = {
  children: React.ReactNode
  className?: string
  size?: 'base' | 'lg'
}

// Body prose wrapper — generous line height, editorial sans, max measure.
export function Prose({ children, className, size = 'base' }: Props) {
  return (
    <div
      className={cn(
        'font-editorial-sans text-editorial-ink/85',
        size === 'lg'
          ? 'max-w-2xl text-lg leading-[1.7] sm:text-xl sm:leading-[1.65]'
          : 'max-w-2xl text-base leading-[1.7] sm:text-[17px]',
        '[&_a]:text-editorial-ink [&_a]:underline [&_a]:underline-offset-4 [&_a]:decoration-editorial-rule hover:[&_a]:decoration-editorial-rust',
        '[&_p+p]:mt-5',
        className,
      )}
    >
      {children}
    </div>
  )
}
