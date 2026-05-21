import { cn } from '@/lib/utils'

export type TrackRecordLogo = { name: string; src: string }

// Founder track-record logo strip (Nukta/ARY, Alibaba, Tiki, and the Build with AI
// sponsors). Scaffolded ahead of the logo assets: pass the logos that exist and it
// renders them monochrome at a uniform height; pass none and it renders nothing (so
// no broken images ship before the assets land). Wire onto /company once the SVGs
// are in public/marketing/logos/track-record/.
export function TrackRecordStrip({
  logos,
  label = 'Operators from',
  className,
}: {
  logos: readonly TrackRecordLogo[]
  label?: string
  className?: string
}) {
  if (logos.length === 0) return null
  return (
    <div className={cn('flex flex-col gap-5', className)}>
      <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.16em] text-editorial-muted">
        {label}
      </p>
      <ul className="flex flex-wrap items-center gap-x-9 gap-y-6">
        {logos.map((l) => (
          <li key={l.src}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={l.src}
              alt={l.name}
              className="h-6 w-auto opacity-60 grayscale transition-opacity hover:opacity-90"
              loading="lazy"
              decoding="async"
            />
          </li>
        ))}
      </ul>
    </div>
  )
}
