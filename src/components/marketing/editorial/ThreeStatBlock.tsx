import { cn } from '@/lib/utils'

type Stat = {
  value: string
  label: string
}

type Props = {
  stats: ReadonlyArray<Stat>
  className?: string
}

// §6.4 Three-stat block. Tabular figures, large editorial weight.
// Stacks vertically on mobile rather than shrinking text (§5.7).
export function ThreeStatBlock({ stats, className }: Props) {
  return (
    <dl
      className={cn(
        'grid grid-cols-1 gap-10 sm:grid-cols-3 sm:gap-8',
        className,
      )}
    >
      {stats.map((stat) => (
        <div key={stat.label} className="flex flex-col gap-3 border-t border-editorial-rule pt-6">
          <dt className="sr-only">{stat.label}</dt>
          <dd
            data-stat
            className="font-editorial-serif text-5xl font-medium leading-none text-editorial-ink tabular-nums sm:text-6xl"
          >
            {stat.value}
          </dd>
          <p className="font-editorial-sans text-base leading-snug text-editorial-muted">
            {stat.label}
          </p>
        </div>
      ))}
    </dl>
  )
}
