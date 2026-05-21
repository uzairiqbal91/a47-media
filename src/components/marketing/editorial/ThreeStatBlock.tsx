import { cn } from '@/lib/utils'
import { CountUp } from '../motion'

type Stat = {
  value: string
  label: string
}

type Props = {
  stats: ReadonlyArray<Stat>
  className?: string
}

// Parse a display value like "50,000+", "$1,200,000", "7 days" into a numeric
// part + affixes so it can count up. Non-integer values (e.g. "0.1%") return
// null and render statically.
function parseStat(value: string): { num: number; prefix: string; suffix: string } | null {
  const m = value.match(/^(\D*)([\d,]+(?:\.\d+)?)(.*)$/)
  if (!m) return null
  const num = Number(m[2].replace(/,/g, ''))
  if (!Number.isFinite(num) || !Number.isInteger(num)) return null
  return { num, prefix: m[1], suffix: m[3] }
}

// §6.4 Three-stat block. Tabular figures, large editorial weight; numbers count
// up once on scroll into view (reduced-motion shows the final value).
export function ThreeStatBlock({ stats, className }: Props) {
  return (
    <dl className={cn('grid grid-cols-1 gap-10 sm:grid-cols-3 sm:gap-8', className)}>
      {stats.map((stat) => {
        const parsed = parseStat(stat.value)
        return (
          <div key={stat.label} className="flex flex-col gap-3 border-t border-editorial-rule pt-6">
            {/* dt (label) before dd (value) in the DOM for a valid dl; flex order
                shows the value on top. */}
            <dt className="order-2 font-editorial-sans text-base leading-snug text-editorial-muted">
              {stat.label}
            </dt>
            <dd className="order-1 font-editorial-serif text-5xl font-medium leading-none text-editorial-ink tabular-nums sm:text-6xl">
              {parsed ? (
                <CountUp value={parsed.num} prefix={parsed.prefix} suffix={parsed.suffix} />
              ) : (
                <span data-stat>{stat.value}</span>
              )}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
