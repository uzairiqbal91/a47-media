import { cn } from '@/lib/utils'
import { Eyebrow } from './Eyebrow'
import { PARTNER_LOGOS } from './constants'
import { FadeUpOnScroll } from '../motion'

type Props = {
  label?: string
  partners: ReadonlyArray<{ name: string; slug: string }>
  className?: string
}

// Partners without a shipped logo fall back to a serif wordmark.
export function LogoStrip({ label = 'We have worked with', partners, className }: Props) {
  return (
    <div className={cn('flex flex-col items-center gap-6 text-center', className)}>
      <Eyebrow>{label}</Eyebrow>
      <ul
        className="flex flex-wrap items-center justify-center gap-x-10 gap-y-6 sm:gap-x-14"
        aria-label="Partner publications"
      >
        {partners.map((p, i) => {
          const logo = PARTNER_LOGOS[p.slug]
          return (
            <li key={p.slug}>
              <FadeUpOnScroll delayMs={i * 80} durationMs={500}>
                {logo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={logo}
                    alt={p.name}
                    className="h-12 w-auto max-w-[300px] object-contain opacity-75 sm:h-14"
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <span className="font-editorial-serif text-xl text-editorial-ink/80 sm:text-2xl">
                    {p.name}
                  </span>
                )}
              </FadeUpOnScroll>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
