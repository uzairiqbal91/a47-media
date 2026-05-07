import { cn } from '@/lib/utils'

type Props = {
  children: React.ReactNode
  attribution?: string
  className?: string
  italic?: boolean
}

// §6.6 Pull quote / callout box.
export function PullQuote({ children, attribution, className, italic = true }: Props) {
  return (
    <figure
      className={cn(
        'border-t-2 border-editorial-ink bg-editorial-callout px-8 py-10 sm:px-12 sm:py-14',
        className,
      )}
    >
      <blockquote
        className={cn(
          'font-editorial-serif text-2xl leading-relaxed text-editorial-ink sm:text-[28px] sm:leading-[1.4]',
          italic && 'italic',
        )}
      >
        {children}
      </blockquote>
      {attribution && (
        <figcaption className="mt-6 font-editorial-sans text-sm uppercase tracking-[0.18em] text-editorial-muted">
          — {attribution}
        </figcaption>
      )}
    </figure>
  )
}
