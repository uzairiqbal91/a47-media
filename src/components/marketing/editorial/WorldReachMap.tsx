'use client'

import { motion } from 'motion/react'
import { cn } from '@/lib/utils'
import { useReducedMotion } from '@/hooks/useReducedMotion'

// A "reach" map on a real dot-matrix world. Continents are a baked dot field
// (public/marketing/world-dots.svg, generated from Natural Earth land at the
// WORLD_BOUNDS below). Hubs and customers are plotted by real lon/lat on top,
// with thin dashed rust arcs from the nearest hub to each customer. Decorative
// (the same locations are named in the legend + surrounding copy), so the grid
// and markers sit under a single labelled role=img.

// MUST stay in sync with WORLD_BOUNDS in scripts/generate-world-dots.mjs (which
// regenerates public/marketing/world-dots.svg), or markers drift off the land.
const WORLD_BOUNDS = { lonMin: -140, lonMax: 165, latMin: -55, latMax: 75 }
const LON_SPAN = WORLD_BOUNDS.lonMax - WORLD_BOUNDS.lonMin
const LAT_SPAN = WORLD_BOUNDS.latMax - WORLD_BOUNDS.latMin

export type GeoMarker = { label: string; lon: number; lat: number }

function project(lon: number, lat: number) {
  return {
    x: ((lon - WORLD_BOUNDS.lonMin) / LON_SPAN) * 100,
    y: ((WORLD_BOUNDS.latMax - lat) / LAT_SPAN) * 100,
  }
}

// Quadratic arc between two projected points, bowed toward the top (north).
function arcPath(a: { x: number; y: number }, b: { x: number; y: number }) {
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy) || 1
  // unit normal; pick the upward-bowing side (negative y)
  let nx = -dy / len
  let ny = dx / len
  if (ny > 0) {
    nx = -nx
    ny = -ny
  }
  const lift = len * 0.18
  const cx = mx + nx * lift
  const cy = my + ny * lift
  return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} Q ${cx.toFixed(2)} ${cy.toFixed(2)} ${b.x.toFixed(2)} ${b.y.toFixed(2)}`
}

export function WorldReachMap({
  hubs,
  customers,
  legendCustomerNames,
  className,
  showLegend = true,
  variant = 'default',
}: {
  hubs: readonly GeoMarker[]
  customers: readonly GeoMarker[]
  /** Override the customer names listed in the legend (e.g. to name a country
   *  whose marker is folded into a co-located hub). Defaults to plotted labels. */
  legendCustomerNames?: readonly string[]
  className?: string
  showLegend?: boolean
  variant?: 'default' | 'compact'
}) {
  const reduced = useReducedMotion()
  const compact = variant === 'compact'
  const hubPts = hubs.map((h) => ({ ...h, ...project(h.lon, h.lat) }))
  const custPts = customers.map((c) => ({ ...c, ...project(c.lon, c.lat) }))

  // Arcs: hub → hub chain, plus each customer to its nearest hub.
  const arcs: string[] = []
  for (let i = 0; i < hubPts.length - 1; i += 1) {
    arcs.push(arcPath(hubPts[i], hubPts[i + 1]))
  }
  if (hubPts.length > 0) {
    for (const c of custPts) {
      let nearest = hubPts[0]
      let best = Infinity
      for (const h of hubPts) {
        const d = (h.x - c.x) ** 2 + (h.y - c.y) ** 2
        if (d < best) {
          best = d
          nearest = h
        }
      }
      arcs.push(arcPath(nearest, c))
    }
  }

  const allLabels = [...hubs, ...customers].map((p) => p.label).join(', ')

  return (
    <figure className={cn('flex flex-col gap-4', className)}>
      <div
        className={cn('relative w-full overflow-hidden', !compact && 'rounded-sm border border-editorial-rule bg-editorial-bg')}
        style={{ aspectRatio: `${LON_SPAN} / ${LAT_SPAN}` }}
        role="img"
        aria-label={`World map of A47 ${compact ? 'client countries' : 'hubs and customers'}: ${allLabels}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/marketing/world-dots.svg"
          alt=""
          aria-hidden="true"
          className="absolute inset-0 h-full w-full select-none"
          style={compact ? { opacity: 0.3 } : undefined}
          draggable={false}
        />

        <svg
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {arcs.map((d, i) =>
            reduced ? (
              <path
                key={i}
                d={d}
                fill="none"
                stroke="var(--editorial-rust)"
                strokeWidth={0.4}
                opacity={0.65}
                vectorEffect="non-scaling-stroke"
              />
            ) : (
              <motion.path
                key={i}
                d={d}
                fill="none"
                stroke="var(--editorial-rust)"
                strokeWidth={0.4}
                opacity={0.65}
                vectorEffect="non-scaling-stroke"
                initial={{ pathLength: 0 }}
                whileInView={{ pathLength: 1 }}
                viewport={{ once: true, margin: '0px 0px -10% 0px' }}
                transition={{ duration: 1.2, ease: [0.2, 0, 0, 1], delay: 0.15 + i * 0.12 }}
              />
            ),
          )}
        </svg>

        {/* Customers — smaller rust dots, no label (named in the legend). The
            outer span owns the translate-centering so Framer's scale on the inner
            dot animates around its own center without fighting the transform. */}
        {custPts.map((c, i) => (
          <span
            key={c.label}
            className="absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${c.x}%`, top: `${c.y}%` }}
            aria-hidden="true"
          >
            {compact ? (
              <span className="block h-[3px] w-[3px] rounded-full bg-[var(--rust-hi,var(--editorial-rust))]" />
            ) : reduced ? (
              <span className="block h-2.5 w-2.5 rounded-full bg-editorial-rust ring-[3px] ring-editorial-bg" />
            ) : (
              <motion.span
                className="block h-2.5 w-2.5 rounded-full bg-editorial-rust ring-[3px] ring-editorial-bg"
                initial={{ scale: 0, opacity: 0 }}
                whileInView={{ scale: 1, opacity: 1 }}
                viewport={{ once: true, margin: '0px 0px -10% 0px' }}
                transition={{ duration: 0.4, ease: [0.2, 0, 0, 1], delay: 0.5 + i * 0.1 }}
              />
            )}
          </span>
        ))}

        {/* Hubs — larger ringed rust dots with labels */}
        {hubPts.map((h) => (
          <div
            key={h.label}
            className="absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${h.x}%`, top: `${h.y}%` }}
            aria-hidden="true"
          >
            <span className="block h-3 w-3 rounded-full bg-editorial-rust ring-4 ring-editorial-rust/20" />
            <span className="absolute left-1/2 top-full mt-1.5 -translate-x-1/2 whitespace-nowrap font-editorial-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-editorial-ink/70">
              {h.label}
            </span>
          </div>
        ))}
      </div>

      {showLegend && (
        <figcaption className="flex flex-col gap-2 font-editorial-sans text-[13px] text-editorial-muted sm:flex-row sm:items-center sm:gap-6">
          <span className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-editorial-rust ring-2 ring-editorial-rust/20" />
            <span>
              <span className="font-semibold text-editorial-ink">Hubs</span>{' '}
              {hubs.map((h) => h.label).join(' · ')}
            </span>
          </span>
          <span className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-editorial-rust/70" />
            <span>
              <span className="font-semibold text-editorial-ink">Customers</span>{' '}
              {(legendCustomerNames ?? customers.map((c) => c.label)).join(' · ')}
            </span>
          </span>
        </figcaption>
      )}
    </figure>
  )
}
