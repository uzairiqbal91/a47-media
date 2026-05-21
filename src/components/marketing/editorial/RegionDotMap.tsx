import { cn } from '@/lib/utils'

// A lightweight "reach" map: cities plotted by real lon/lat onto a dotted grid,
// A47 hubs in rust, thin rust spokes from the hub to each engagement. No world-map
// asset or charting dep, points are positioned by percentage against their own
// padded bounding box, so the same component works for a wide spread (US -> South
// Asia) and a tight pair (Dubai/KL). Decorative (regions are also stated in the
// surrounding copy), so the grid/markers are aria-hidden under a labelled role=img.

export type GeoPoint = {
  label: string
  lon: number
  lat: number
  primary?: boolean
  /** Place the label above ('top') or below ('bottom', default) the dot. */
  labelDir?: 'top' | 'bottom'
}

function bounds(points: readonly GeoPoint[]) {
  const lons = points.map((p) => p.lon)
  const lats = points.map((p) => p.lat)
  let minLon = Math.min(...lons)
  let maxLon = Math.max(...lons)
  let minLat = Math.min(...lats)
  let maxLat = Math.max(...lats)
  const padLon = Math.max((maxLon - minLon) * 0.28, 14)
  const padLat = Math.max((maxLat - minLat) * 0.45, 12)
  return {
    minLon: minLon - padLon,
    maxLon: maxLon + padLon,
    minLat: minLat - padLat,
    maxLat: maxLat + padLat,
  }
}

export function RegionDotMap({
  points,
  className,
  aspectClassName = 'aspect-[2/1]',
  connect = true,
}: {
  points: readonly GeoPoint[]
  className?: string
  aspectClassName?: string
  connect?: boolean
}) {
  const b = bounds(points)
  const pos = (p: GeoPoint) => ({
    left: ((p.lon - b.minLon) / (b.maxLon - b.minLon)) * 100,
    top: ((b.maxLat - p.lat) / (b.maxLat - b.minLat)) * 100,
  })

  const primaries = points.filter((p) => p.primary)
  const hub = primaries[0] ?? points[0]
  const lines: [GeoPoint, GeoPoint][] = []
  if (connect && points.length > 1) {
    for (let i = 0; i < primaries.length - 1; i += 1) {
      lines.push([primaries[i], primaries[i + 1]])
    }
    points
      .filter((p) => !p.primary && p !== hub)
      .forEach((p) => lines.push([hub, p]))
  }

  return (
    <div
      className={cn(
        'relative w-full overflow-hidden rounded-sm border border-editorial-rule bg-editorial-bg',
        aspectClassName,
        className,
      )}
      role="img"
      aria-label={`Map of A47 locations and engagements: ${points
        .map((p) => p.label)
        .join(', ')}`}
    >
      <div
        className="absolute inset-0 opacity-70"
        style={{
          backgroundImage:
            'radial-gradient(circle, var(--editorial-rule) 1px, transparent 1.3px)',
          backgroundSize: '18px 18px',
        }}
        aria-hidden="true"
      />
      {lines.length > 0 && (
        <svg
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {lines.map(([a, c], i) => {
            const pa = pos(a)
            const pc = pos(c)
            return (
              <line
                key={i}
                x1={pa.left}
                y1={pa.top}
                x2={pc.left}
                y2={pc.top}
                stroke="var(--editorial-rust)"
                strokeWidth={0.35}
                strokeDasharray="1.4 1.4"
                opacity={0.45}
                vectorEffect="non-scaling-stroke"
              />
            )
          })}
        </svg>
      )}
      {points.map((p) => {
        const { left, top } = pos(p)
        const dir = p.labelDir ?? 'bottom'
        return (
          <div
            key={p.label}
            className="absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${left}%`, top: `${top}%` }}
            aria-hidden="true"
          >
            <span
              className={cn(
                'block rounded-full',
                p.primary
                  ? 'h-3 w-3 bg-editorial-rust ring-4 ring-editorial-rust/20'
                  : 'h-2 w-2 bg-editorial-rust/70',
              )}
            />
            <span
              className={cn(
                'absolute left-1/2 -translate-x-1/2 whitespace-nowrap font-editorial-sans text-[11px] font-semibold uppercase tracking-[0.12em] text-editorial-ink/70',
                dir === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5',
              )}
            >
              {p.label}
            </span>
          </div>
        )
      })}
    </div>
  )
}
