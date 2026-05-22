'use client'

import { motion } from 'motion/react'
import { cn } from '@/lib/utils'
import { useReducedMotion } from '@/hooks/useReducedMotion'

// Cost per published story: A47 (measured) vs published newsroom benchmarks. The
// spread is ~$0.20 to ~$1,000+, so bars use a logarithmic scale; the real dollar
// values sit in text beside each bar (honest + screen-reader accessible). The
// newsroom figures are sourced — Columbia Journalism Review's "The Business of
// Digital Journalism" (see the cited figcaption) — not internal estimates.

const CJR_SOURCE_URL =
  'https://www.cjr.org/the_business_of_digital_journalism/chapter_seven_dollars_and_dimes.php'

type Row = {
  name: string
  amount: number // numeric anchor for the log-scale bar
  label: string // displayed value
  measured?: boolean
}

const ROWS: readonly Row[] = [
  { name: 'A47', amount: 0.2, label: '$0.20', measured: true },
  { name: 'Stringer story', amount: 85, label: '~$85' },
  { name: 'Staff-written story', amount: 227, label: '~$227' },
  { name: 'Nonprofit newsroom', amount: 450, label: '~$450' },
  { name: 'Policy newsroom', amount: 1000, label: '~$1,000+' },
]

const LOG_MIN = Math.log10(0.1)
const LOG_MAX = Math.log10(2000)

function widthPct(amount: number): number {
  const pct = ((Math.log10(amount) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 100
  return Math.max(5, Math.min(100, Math.round(pct * 10) / 10))
}

export function CostPerStoryChart({ className }: { className?: string }) {
  const reduced = useReducedMotion()
  return (
    <figure className={cn('flex flex-col gap-6', className)}>
      <ul className="flex flex-col gap-5">
        {ROWS.map((row, i) => (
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
              </span>
            </div>
            <div
              className="h-2.5 w-full overflow-hidden rounded-full bg-editorial-rule"
              aria-hidden="true"
            >
              {reduced ? (
                <div
                  className={cn(
                    'h-full rounded-full',
                    row.measured ? 'bg-editorial-rust' : 'bg-editorial-muted',
                  )}
                  style={{ width: `${widthPct(row.amount)}%` }}
                />
              ) : (
                <motion.div
                  className={cn(
                    'h-full rounded-full',
                    row.measured ? 'bg-editorial-rust' : 'bg-editorial-muted',
                  )}
                  initial={{ width: 0 }}
                  whileInView={{ width: `${widthPct(row.amount)}%` }}
                  viewport={{ once: true, margin: '0px 0px -10% 0px' }}
                  transition={{ duration: 1, ease: [0.2, 0, 0, 1], delay: i * 0.08 }}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
      <figcaption className="font-editorial-sans text-xs italic leading-relaxed text-editorial-muted">
        Cost per published story. A47&rsquo;s $0.20 is measured. Newsroom figures
        are reported in Columbia Journalism Review&rsquo;s{' '}
        <a
          href={CJR_SOURCE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 hover:text-editorial-ink"
        >
          The Business of Digital Journalism
        </a>
        : stringer $85 and staff-written $227 (before editing and production,
        which can triple it) at a mid-size daily; $450 at nonprofit CT Mirror;
        $1,000+ at Gotham Gazette. Bars use a logarithmic scale.
      </figcaption>
    </figure>
  )
}
