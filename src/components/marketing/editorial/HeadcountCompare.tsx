import { cn } from '@/lib/utils'

// Headcount comparison: the editorial FTEs a traditional newsroom needs to ship
// A47's volume (~50 shown, representing 30-100+) vs A47's two people. The wall of
// muted figures against two rust figures is the "50-person output, headcount of
// two" claim, made visual.

function Figure({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 12 16"
      className={cn('h-4 w-3 shrink-0', className)}
      aria-hidden="true"
      fill="currentColor"
    >
      <circle cx="6" cy="3.2" r="3" />
      <path d="M0 16c0-3.3 2.7-6 6-6s6 2.7 6 6Z" />
    </svg>
  )
}

const TRADITIONAL_FIGURES = Array.from({ length: 50 })

export function HeadcountCompare({ className }: { className?: string }) {
  return (
    <figure
      className={cn(
        'grid grid-cols-1 gap-px overflow-hidden rounded-sm border border-editorial-rule bg-editorial-rule sm:grid-cols-[1.7fr_1fr]',
        className,
      )}
    >
      <div className="flex flex-col gap-5 bg-editorial-bg p-6 sm:p-8">
        <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.16em] text-editorial-muted">
          Traditional newsroom
        </p>
        <div
          className="flex flex-wrap gap-x-1.5 gap-y-2 text-editorial-muted"
          aria-hidden="true"
        >
          {TRADITIONAL_FIGURES.map((_, i) => (
            <Figure key={i} />
          ))}
        </div>
        <p className="font-editorial-serif text-lg leading-snug text-editorial-ink">
          30&ndash;100+ editorial FTEs
        </p>
      </div>
      <div className="flex flex-col gap-5 bg-editorial-bg p-6 sm:p-8">
        <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.16em] text-editorial-rust">
          A47
        </p>
        <div className="flex items-end gap-1.5 text-editorial-rust" aria-hidden="true">
          <Figure className="h-7 w-5" />
          <Figure className="h-7 w-5" />
        </div>
        <p className="font-editorial-serif text-lg leading-snug text-editorial-ink">
          2 people{' '}
          <span className="text-editorial-muted">+ 6 agents, unattended</span>
        </p>
      </div>
    </figure>
  )
}
