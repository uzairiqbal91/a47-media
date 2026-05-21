import { cn } from '@/lib/utils'

// Cost per published story: A47 (measured) vs traditional newsrooms (estimated).
// The spread is ~$0.20 to ~$1,700, so bars use a logarithmic scale; the real
// dollar values sit in text beside each bar (honest + screen-reader accessible).
// Competitor figures are derivations (editorial budget ÷ output) and are labelled
// "est." inline so no single number reads as a sourced fact. Numbers per the A47
// source-of-truth (SR007).

type Row = {
  name: string
  amount: number // numeric anchor for the log-scale bar
  label: string // displayed value
  measured?: boolean
}

const ROWS: readonly Row[] = [
  { name: 'A47', amount: 0.2, label: '$0.20', measured: true },
  { name: 'Reuters', amount: 85, label: '~$85' },
  { name: 'Bloomberg', amount: 260, label: '~$200–320' },
  { name: 'Gulf News', amount: 950, label: '~$700–1,200' },
  { name: 'The National', amount: 1400, label: '~$1,100–1,700' },
]

const LOG_MIN = Math.log10(0.1)
const LOG_MAX = Math.log10(2000)

function widthPct(amount: number): number {
  const pct = ((Math.log10(amount) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 100
  return Math.max(5, Math.min(100, Math.round(pct * 10) / 10))
}

export function CostPerStoryChart({ className }: { className?: string }) {
  return (
    <figure className={cn('flex flex-col gap-6', className)}>
      <ul className="flex flex-col gap-5">
        {ROWS.map((row) => (
          <li key={row.name} className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-4">
              <span
                className={cn(
                  'font-editorial-sans text-sm',
                  row.measured
                    ? 'font-semibold text-editorial-ink'
                    : 'text-editorial-muted',
                )}
              >
                {row.name}
              </span>
              <span className="flex items-baseline gap-1.5">
                <span
                  className={cn(
                    'font-editorial-sans text-sm tabular-nums',
                    row.measured
                      ? 'font-semibold text-editorial-rust'
                      : 'text-editorial-ink/75',
                  )}
                >
                  {row.label}
                </span>
                {row.measured ? null : (
                  <span className="font-editorial-sans text-[10px] uppercase tracking-[0.14em] text-editorial-muted">
                    est.
                  </span>
                )}
              </span>
            </div>
            <div
              className="h-2.5 w-full overflow-hidden rounded-full bg-editorial-rule"
              aria-hidden="true"
            >
              <div
                className={cn(
                  'h-full rounded-full',
                  row.measured ? 'bg-editorial-rust' : 'bg-editorial-muted',
                )}
                style={{ width: `${widthPct(row.amount)}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
      <figcaption className="font-editorial-sans text-xs italic leading-relaxed text-editorial-muted">
        Cost per published story. A47&rsquo;s $0.20 is measured; competitor figures
        are estimates (annual editorial budget ÷ published output). Bars use a
        logarithmic scale.
      </figcaption>
    </figure>
  )
}
