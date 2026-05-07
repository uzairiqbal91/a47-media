import Link from 'next/link'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { cn } from '@/lib/utils'

type Props = {
  children: React.ReactNode
  href: string
  external?: boolean
  className?: string
}

// §6.2 Secondary inline arrow link. No fill; underline on hover.
export function ArrowLink({ children, href, external, className }: Props) {
  const Arrow = external ? ArrowUpRight : ArrowRight

  const classes = cn(
    'group inline-flex items-baseline gap-1.5 font-editorial-sans text-[15px] font-medium text-editorial-ink underline-offset-4 transition-colors duration-200 hover:underline focus-visible:underline focus-visible:outline-none',
    className,
  )

  if (external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={classes}>
        {children}
        <Arrow
          size={14}
          className="self-center transition-transform duration-200 group-hover:translate-x-0.5"
          aria-hidden
        />
      </a>
    )
  }

  return (
    <Link href={href} className={classes}>
      {children}
      <Arrow
        size={14}
        className="self-center transition-transform duration-200 group-hover:translate-x-0.5"
        aria-hidden
      />
    </Link>
  )
}
