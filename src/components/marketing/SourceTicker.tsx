'use client'

import { Marquee } from './motion'

// Real wires/sources A47 monitors, shown as a continuous ticker so "400+ sources,
// continuously" is felt rather than asserted. Names only; no logos required.
const SOURCES = [
  'Reuters',
  'Bloomberg',
  'Financial Times',
  'BBC News',
  'Al Jazeera',
  'The New York Post',
  'Associated Press',
  'Nikkei',
  'The National',
  'Gulf News',
  'Agence France-Presse',
  'CNBC',
] as const

function Item({ label }: { label: string }) {
  return (
    <span className="flex items-center gap-6 whitespace-nowrap px-6">
      <span className="font-editorial-sans text-sm font-medium text-editorial-ink/55">
        {label}
      </span>
      <span className="h-1 w-1 rounded-full bg-editorial-rust/60" aria-hidden="true" />
    </span>
  )
}

export function SourceTicker() {
  return (
    <div
      className="relative flex items-center gap-6"
      role="img"
      aria-label="A47 continuously monitors 400+ sources, including Reuters, Bloomberg, the Financial Times, BBC News, Al Jazeera, and the Associated Press."
    >
      <span className="hidden shrink-0 font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-muted sm:inline">
        Monitoring now
      </span>
      <div className="relative flex-1 overflow-hidden">
        {/* edge fades so names dissolve into the cream rather than hard-clipping */}
        <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-16 bg-gradient-to-r from-editorial-bg to-transparent" aria-hidden="true" />
        <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-16 bg-gradient-to-l from-editorial-bg to-transparent" aria-hidden="true" />
        <Marquee durationSec={40}>
          {SOURCES.map((s) => (
            <Item key={s} label={s} />
          ))}
          <span className="flex items-center px-6">
            <span className="whitespace-nowrap font-editorial-sans text-sm font-semibold text-editorial-rust">
              + 400 more
            </span>
          </span>
        </Marquee>
      </div>
    </div>
  )
}
