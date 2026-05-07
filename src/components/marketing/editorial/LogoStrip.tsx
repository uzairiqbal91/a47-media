import { cn } from '@/lib/utils'
import { Eyebrow } from './Eyebrow'

type Props = {
  label?: string
  partners: ReadonlyArray<{ name: string; slug: string }>
  className?: string
}

// §6.3 Customer logo strip. Until A47 ships SVG logos, we render each partner
// name as a monochrome wordmark in the editorial serif — looks intentional,
// not broken. Swap to <Image> per partner when SVGs land.
export function LogoStrip({ label = 'In paid pilot with', partners, className }: Props) {
  return (
    <div className={cn('flex flex-col items-center gap-6 text-center', className)}>
      <Eyebrow>{label}</Eyebrow>
      <ul
        className="flex flex-wrap items-center justify-center gap-x-10 gap-y-6 sm:gap-x-14"
        aria-label="Partner publications"
      >
        {partners.map((p) => (
          <li
            key={p.slug}
            className="font-editorial-serif text-xl text-editorial-ink/80 sm:text-2xl"
          >
            {p.name}
          </li>
        ))}
      </ul>
    </div>
  )
}
