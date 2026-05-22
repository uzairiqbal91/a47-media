'use client'

import { motion } from 'motion/react'
import { cn } from '@/lib/utils'
import { useReducedMotion } from '@/hooks/useReducedMotion'

// The compounding loop, made visual: editorial rules the system has learned for a
// masthead grow month over month (and the gaps widen, so it reads as compounding,
// not linear). Bars reveal by scaling up from the baseline on scroll into view;
// the resting state is the full bar, so it is correct under reduced motion / no JS.

const DATA = [
  { label: 'Month 1', value: 5 },
  { label: 'Month 3', value: 15 },
  { label: 'Month 6', value: 30 },
  { label: 'Month 12', value: 50 },
] as const

const MAX = 50
const EASE_OUT: [number, number, number, number] = [0.2, 0, 0, 1]

export function CompoundingBars({ className }: { className?: string }) {
  const reduced = useReducedMotion()
  return (
    <figure
      className={cn(
        'flex flex-col gap-5 rounded-sm border border-editorial-rule bg-editorial-bg p-6 sm:p-8',
        className,
      )}
      role="img"
      aria-label="Editorial rules learned per masthead: about 5 in month 1, 15 by month 3, 30 by month 6, and 50 by month 12."
    >
      <div className="grid grid-cols-4 items-end gap-4 sm:gap-6" style={{ height: 200 }}>
        {DATA.map((d, i) => {
          const pct = (d.value / MAX) * 100
          return (
            <div key={d.label} className="flex h-full flex-col items-center justify-end gap-2">
              <span className="font-editorial-serif text-xl font-medium tabular-nums text-editorial-ink sm:text-2xl">
                {d.value}
              </span>
              <div className="flex w-full flex-1 items-end">
                <motion.div
                  className="w-full origin-bottom rounded-t-sm bg-editorial-rust"
                  style={{ height: `${pct}%` }}
                  initial={reduced ? false : { scaleY: 0 }}
                  whileInView={{ scaleY: 1 }}
                  viewport={{ once: true, margin: '0px 0px -10% 0px' }}
                  transition={{ duration: 0.8, ease: EASE_OUT, delay: i * 0.12 }}
                />
              </div>
            </div>
          )
        })}
      </div>
      <div className="grid grid-cols-4 gap-4 border-t border-editorial-rule pt-3 sm:gap-6">
        {DATA.map((d) => (
          <span
            key={d.label}
            className="text-center font-editorial-sans text-xs font-medium uppercase tracking-[0.1em] text-editorial-muted"
          >
            {d.label}
          </span>
        ))}
      </div>
      <figcaption className="font-editorial-sans text-xs italic leading-relaxed text-editorial-muted">
        Editorial rules learned per masthead, from approvals and edits. The longer
        you run A47, the more it knows, and the higher the cost of starting over.
      </figcaption>
    </figure>
  )
}
