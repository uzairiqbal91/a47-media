'use client'

import Image from 'next/image'
import { useState } from 'react'
import { cn } from '@/lib/utils'
import { NAMED_PARTNERS, PARTNER_LOGOS, AGENT_MEDIA_BASE } from './constants'
import { LoopingVideo } from '../LoopingVideo'
import { AssetPlaceholder } from '../AssetPlaceholder'

// Named-partner showcase with a vertical filter so a buyer can self-select the
// segment that matches them (and it ties Customers back to the Solutions pages).
// Filtering is instant and accessible (aria-pressed chips); each card carries its
// vertical as a chip.

type PartnerSlug = (typeof NAMED_PARTNERS)[number]['slug']

const VERTICAL: Record<PartnerSlug, string> = {
  myco: 'OTT',
  daman: 'Financial',
  'mena-fintech': 'Financial',
  timebeam: 'Brand',
}

const VISUALS: Partial<
  Record<PartnerSlug, { video?: string; poster?: string; screenshot?: string; placeholder?: string }>
> = {
  myco: { video: `${AGENT_MEDIA_BASE}/myco-loop.mp4`, poster: `${AGENT_MEDIA_BASE}/myco-poster.jpg` },
  timebeam: { video: `${AGENT_MEDIA_BASE}/timebeam-loop.mp4`, poster: `${AGENT_MEDIA_BASE}/timebeam-poster.jpg` },
  daman: { video: `${AGENT_MEDIA_BASE}/daman-loop.mp4`, poster: `${AGENT_MEDIA_BASE}/daman-poster.jpg` },
  'mena-fintech': { video: `${AGENT_MEDIA_BASE}/mena-loop.mp4`, poster: `${AGENT_MEDIA_BASE}/mena-poster.jpg` },
}

const FILTERS = ['All', 'OTT', 'Financial', 'Brand'] as const

export function CustomerShowcase() {
  const [active, setActive] = useState<(typeof FILTERS)[number]>('All')
  const partners = NAMED_PARTNERS.filter(
    (p) => active === 'All' || VERTICAL[p.slug] === active,
  )

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter customers by sector">
        {FILTERS.map((f) => {
          const on = active === f
          return (
            <button
              key={f}
              type="button"
              aria-pressed={on}
              onClick={() => setActive(f)}
              className={cn(
                'rounded-sm border px-4 py-2 font-editorial-sans text-sm font-medium transition-colors',
                on
                  ? 'border-editorial-rust bg-editorial-rust text-white'
                  : 'border-editorial-rule text-editorial-ink/70 hover:border-editorial-ink/40 hover:text-editorial-ink',
              )}
            >
              {f}
            </button>
          )
        })}
      </div>

      <ul className="grid grid-cols-1 gap-px overflow-hidden rounded-sm border border-editorial-rule bg-editorial-rule sm:grid-cols-2">
        {partners.map((p) => {
          const visual = VISUALS[p.slug]
          const logo = PARTNER_LOGOS[p.slug]
          return (
            <li key={p.slug} className="flex flex-col gap-6 bg-editorial-bg p-10">
              <div className="overflow-hidden rounded-sm border border-editorial-rule">
                {visual?.video ? (
                  <LoopingVideo
                    src={visual.video}
                    poster={visual.poster ?? ''}
                    className="aspect-video"
                  />
                ) : visual?.screenshot ? (
                  <div className="relative aspect-video w-full">
                    <Image
                      src={visual.screenshot}
                      alt={`${p.name}'s live site, produced by A47`}
                      fill
                      sizes="(max-width: 640px) 100vw, 50vw"
                      className="object-cover object-top"
                    />
                  </div>
                ) : logo ? (
                  <div className="flex aspect-video items-center justify-center bg-editorial-callout p-8">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={logo}
                      alt={`${p.name} logo`}
                      className="max-h-14 w-auto max-w-[65%] opacity-80"
                      loading="lazy"
                      decoding="async"
                    />
                  </div>
                ) : (
                  <AssetPlaceholder
                    label={visual?.placeholder ?? `${p.name}, representative visual`}
                    aspectClassName="aspect-video"
                  />
                )}
              </div>
              <div className="flex flex-col gap-2">
                <span className="inline-flex w-fit items-center rounded-sm border border-editorial-rule px-2 py-0.5 font-editorial-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-editorial-muted">
                  {VERTICAL[p.slug]}
                </span>
                <h3 className="font-editorial-serif text-3xl font-medium text-editorial-ink">
                  {p.name}
                </h3>
                <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-rust">
                  {p.engagement}
                </p>
              </div>
              <p className="font-editorial-sans text-[15px] leading-relaxed text-editorial-ink/85">
                {p.scope}
              </p>
              <div className="mt-auto flex flex-col gap-2 border-t border-editorial-rule pt-5">
                <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-muted">
                  Outcome
                </p>
                <p className="font-editorial-serif text-lg leading-snug text-editorial-ink">
                  {p.outcome}
                </p>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
