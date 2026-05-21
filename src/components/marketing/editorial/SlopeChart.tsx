import { cn } from '@/lib/utils'

// Slopegraph for before -> after data (the honest form for two-point series). Lines
// are drawn in SVG (stretch with the box, non-scaling stroke); dots, value labels,
// year labels, and the legend are HTML so the text stays crisp and responsive. No
// charting dependency. Numbers come from the page that uses it (cited in the caption).

export type SlopeSeries = {
  name: string
  start: number
  end: number
  primary?: boolean
}

const X0 = 18
const X1 = 82

export function SlopeChart({
  startLabel,
  endLabel,
  series,
  format = (n) => String(n),
  caption,
  className,
  aspectClassName = 'aspect-[16/9]',
}: {
  startLabel: string
  endLabel: string
  series: readonly SlopeSeries[]
  format?: (n: number) => string
  caption?: React.ReactNode
  className?: string
  aspectClassName?: string
}) {
  const top = Math.max(...series.flatMap((s) => [s.start, s.end])) * 1.18
  const y = (v: number) => 18 + (1 - v / top) * 70

  return (
    <figure className={cn('flex flex-col gap-4', className)}>
      <div
        className={cn(
          'relative w-full overflow-hidden rounded-sm border border-editorial-rule bg-editorial-bg',
          aspectClassName,
        )}
        role="img"
        aria-label={`${startLabel} to ${endLabel}: ${series
          .map((s) => `${s.name} ${format(s.start)} to ${format(s.end)}`)
          .join('; ')}`}
      >
        <svg
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <line x1={X0} y1={14} x2={X0} y2={90} stroke="var(--editorial-rule)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <line x1={X1} y1={14} x2={X1} y2={90} stroke="var(--editorial-rule)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          {series.map((s, i) => (
            <line
              key={i}
              x1={X0}
              y1={y(s.start)}
              x2={X1}
              y2={y(s.end)}
              stroke="var(--editorial-rust)"
              strokeWidth={s.primary ? 2 : 1.25}
              opacity={s.primary ? 1 : 0.45}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        <span className="absolute top-[4%] -translate-x-1/2 font-editorial-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-editorial-muted" style={{ left: `${X0}%` }}>
          {startLabel}
        </span>
        <span className="absolute top-[4%] -translate-x-1/2 font-editorial-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-editorial-muted" style={{ left: `${X1}%` }}>
          {endLabel}
        </span>
        {series.flatMap((s, i) => [
          <Endpoint key={`${i}s`} left={X0} top={y(s.start)} value={format(s.start)} primary={s.primary} />,
          <Endpoint key={`${i}e`} left={X1} top={y(s.end)} value={format(s.end)} primary={s.primary} />,
        ])}
      </div>
      {series.length > 1 && (
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {series.map((s, i) => (
            <span key={i} className="flex items-center gap-2 font-editorial-sans text-xs text-editorial-ink/75">
              <span className={cn('h-0.5 w-4', s.primary ? 'bg-editorial-rust' : 'bg-editorial-rust/45')} />
              {s.name}
            </span>
          ))}
        </div>
      )}
      {caption && (
        <figcaption className="font-editorial-sans text-xs italic leading-relaxed text-editorial-muted">
          {caption}
        </figcaption>
      )}
    </figure>
  )
}

function Endpoint({
  left,
  top,
  value,
  primary,
}: {
  left: number
  top: number
  value: string
  primary?: boolean
}) {
  return (
    <div
      className="absolute -translate-x-1/2 -translate-y-1/2"
      style={{ left: `${left}%`, top: `${top}%` }}
      aria-hidden="true"
    >
      <span
        className={cn(
          'block rounded-full',
          primary ? 'h-2.5 w-2.5 bg-editorial-rust' : 'h-2 w-2 bg-editorial-rust/60',
        )}
      />
      <span
        className={cn(
          'absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap font-editorial-sans text-xs tabular-nums',
          primary ? 'font-semibold text-editorial-ink' : 'text-editorial-ink/70',
        )}
      >
        {value}
      </span>
    </div>
  )
}
