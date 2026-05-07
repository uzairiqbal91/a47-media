import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CAL_BOOKING_URL } from './constants'

type Props = {
  children?: React.ReactNode
  href?: string
  external?: boolean
  className?: string
  size?: 'md' | 'lg'
}

// §6.1 Primary CTA. Always rust accent. Defaults to "Book a paid pilot" + Cal.com.
export function PrimaryCTA({
  children = 'Book a paid pilot',
  href = CAL_BOOKING_URL,
  external = true,
  className,
  size = 'md',
}: Props) {
  const sizeClasses =
    size === 'lg' ? 'px-7 py-4 text-base' : 'px-6 py-3 text-[15px]'

  const classes = cn(
    'group inline-flex items-center gap-2 rounded-sm bg-editorial-rust font-editorial-sans font-medium text-white shadow-sm transition-colors duration-200 hover:bg-editorial-rust-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-editorial-rust focus-visible:ring-offset-2 focus-visible:ring-offset-editorial-bg',
    sizeClasses,
    className,
  )

  if (external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={classes}>
        {children}
        <ArrowUpRight
          size={size === 'lg' ? 18 : 16}
          className="transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
          aria-hidden
        />
      </a>
    )
  }

  return (
    <Link href={href} className={classes}>
      {children}
      <ArrowUpRight
        size={size === 'lg' ? 18 : 16}
        className="transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
        aria-hidden
      />
    </Link>
  )
}
