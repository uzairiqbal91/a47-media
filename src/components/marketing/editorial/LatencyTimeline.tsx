'use client'

import { motion } from 'motion/react'
import { cn } from '@/lib/utils'
import { useReducedMotion } from '@/hooks/useReducedMotion'

// Horizontal time axis: one market event rendered into every format across the
// trading day (alert in seconds, explainer in minutes, wrap by close). The track
// fills and the markers reveal on scroll; resting state is fully drawn.

const EASE_OUT: [number, number, number, number] = [0.2, 0, 0, 1]

export type LatencyStep = { time: string; label: string }

export function LatencyTimeline({
  steps,
  className,
}: {
  steps: readonly LatencyStep[]
  className?: string
}) {
  const reduced = useReducedMotion()
  return (
    <figure
      className={cn('flex flex-col gap-6', className)}
      role="img"
      aria-label={`Time from event to published: ${steps
        .map((s) => `${s.time} ${s.label}`)
        .join('; ')}.`}
    >
      <div className="relative pt-1">
        {/* track */}
        <div className="absolute left-0 right-0 top-2 h-px bg-editorial-rule" aria-hidden="true" />
        <motion.div
          className="absolute left-0 right-0 top-2 h-px origin-left bg-editorial-rust"
          aria-hidden="true"
          initial={reduced ? false : { scaleX: 0 }}
          whileInView={{ scaleX: 1 }}
          viewport={{ once: true, margin: '0px 0px -10% 0px' }}
          transition={{ duration: 1.1, ease: EASE_OUT }}
        />
        <ol
          className="relative grid gap-4"
          style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
        >
          {steps.map((s, i) => (
            <li key={s.label} className="flex flex-col items-start gap-4">
              <span
                className="h-4 w-4 rounded-full border-2 border-editorial-rust bg-editorial-bg"
                aria-hidden="true"
              />
              <motion.div
                className="flex flex-col gap-1"
                initial={reduced ? false : { opacity: 0, y: 8 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: '0px 0px -10% 0px' }}
                transition={{ duration: 0.4, ease: EASE_OUT, delay: reduced ? 0 : 0.25 + i * 0.12 }}
              >
                <span className="font-editorial-serif text-2xl font-medium leading-none text-editorial-ink sm:text-3xl">
                  {s.time}
                </span>
                <span className="font-editorial-sans text-sm leading-snug text-editorial-muted">
                  {s.label}
                </span>
              </motion.div>
            </li>
          ))}
        </ol>
      </div>
    </figure>
  )
}
