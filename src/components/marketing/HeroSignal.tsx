'use client'

import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { Check } from 'lucide-react'
import { useReducedMotion } from '@/hooks/useReducedMotion'

/**
 * Hero live panel: a self-running mini-demo of one signal becoming a verified,
 * multi-format story. Loops through four phases (detected -> verifying -> writing
 * -> published) so the newsroom reads as *alive* in the fold. Floating proof
 * chips ($0.20, 12 min, 0.1%) frame the card. Under reduced motion it locks to
 * the final, fully-published frame. Decorative narrative -> aria-hidden; the real
 * proof numbers also live as text elsewhere on the page.
 */

const PHASES = [
  'Signal detected',
  'Verifying across 9 sources',
  'Writing in your voice',
  'Published in 4 formats',
] as const

const SOURCES = Array.from({ length: 9 })
const OUTPUT_FORMATS = ['Article', 'Video', 'Carousel', 'Alert'] as const
const EASE_OUT: [number, number, number, number] = [0.2, 0, 0, 1]

export function HeroSignal() {
  const reduced = useReducedMotion()
  const [phase, setPhase] = useState(reduced ? 3 : 0)

  useEffect(() => {
    if (reduced) {
      setPhase(3)
      return
    }
    const id = setInterval(() => setPhase((p) => (p + 1) % 4), 2100)
    return () => clearInterval(id)
  }, [reduced])

  return (
    <div className="relative mx-auto w-full max-w-[460px] px-3 py-6 lg:max-w-none" aria-hidden="true">
      {/* The wire card */}
      <div className="relative overflow-hidden rounded-md border border-editorial-rule bg-editorial-bg shadow-[0_24px_60px_-30px_rgba(26,26,26,0.35)]">
        {/* phase progress hairline */}
        <div className="h-0.5 w-full bg-editorial-rule">
          <motion.div
            className="h-full bg-editorial-rust"
            animate={{ width: `${((phase + 1) / 4) * 100}%` }}
            transition={{ duration: 0.5, ease: EASE_OUT }}
          />
        </div>

        <div className="flex flex-col gap-5 p-6">
          {/* header */}
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-2 font-editorial-sans text-[11px] font-semibold uppercase tracking-[0.18em] text-editorial-muted">
              <span className="relative inline-flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-editorial-rust opacity-75" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-editorial-rust" />
              </span>
              A47 wire
            </span>
            <motion.span
              key={phase}
              initial={reduced ? false : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: EASE_OUT }}
              className="font-editorial-sans text-[12px] font-medium text-editorial-rust"
            >
              {PHASES[phase]}
            </motion.span>
          </div>

          {/* headline */}
          <div className="flex flex-col gap-1.5">
            <p className="font-editorial-serif text-[22px] font-medium leading-[1.15] text-editorial-ink">
              Central bank holds rates as inflation cools
            </p>
            <p className="font-editorial-sans text-[13px] text-editorial-muted">
              World &middot; 3 min read &middot; in your masthead voice
            </p>
          </div>

          {/* verification row */}
          <div className="flex items-center justify-between gap-3 border-t border-editorial-rule pt-4">
            <div className="flex items-center gap-2.5">
              <span className="font-editorial-sans text-[12px] text-editorial-muted">Sources</span>
              <div className="flex items-center gap-1">
                {SOURCES.map((_, i) => (
                  <motion.span
                    key={i}
                    className="h-1.5 w-1.5 rounded-full"
                    animate={{
                      backgroundColor: phase >= 1 ? 'var(--editorial-rust)' : 'var(--editorial-rule)',
                      scale: phase >= 1 ? 1 : 0.7,
                    }}
                    transition={{ duration: 0.3, ease: EASE_OUT, delay: reduced ? 0 : i * 0.04 }}
                  />
                ))}
              </div>
            </div>
            <motion.span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-editorial-sans text-[11px] font-semibold uppercase tracking-[0.1em] text-editorial-teal"
              style={{ backgroundColor: 'rgba(14, 74, 92, 0.1)' }}
              animate={{ opacity: phase >= 2 ? 1 : 0.25 }}
              transition={{ duration: 0.4, ease: EASE_OUT }}
            >
              <Check size={11} strokeWidth={3} aria-hidden /> High
            </motion.span>
          </div>

          {/* formats row */}
          <div className="flex flex-wrap gap-1.5">
            {OUTPUT_FORMATS.map((f, i) => (
              <motion.span
                key={f}
                className="rounded-sm border border-editorial-rule bg-editorial-callout px-2.5 py-1 font-editorial-sans text-[12px] font-medium text-editorial-ink"
                animate={{
                  opacity: phase >= 3 ? 1 : 0.2,
                  y: phase >= 3 ? 0 : 6,
                }}
                transition={{ duration: 0.4, ease: EASE_OUT, delay: reduced ? 0 : i * 0.07 }}
              >
                {f}
              </motion.span>
            ))}
          </div>
        </div>
      </div>

      {/* Floating proof chips, positioned to kiss the card corners, never over text */}
      <ProofChip className="-left-1 top-3 sm:-left-4" delay={0.1}>
        <span className="font-editorial-serif text-base font-medium text-editorial-ink">$0.20</span>
        <span className="text-editorial-muted">/ story</span>
      </ProofChip>
      <ProofChip className="-right-1 top-[56%] sm:-right-4" delay={0.25}>
        <span className="font-editorial-serif text-base font-medium text-editorial-ink">12 min</span>
        <span className="text-editorial-muted">to publish</span>
      </ProofChip>
      <ProofChip className="-left-1 bottom-4 sm:-left-4" delay={0.4}>
        <span className="font-editorial-serif text-base font-medium text-editorial-ink">0.1%</span>
        <span className="text-editorial-muted">correction rate</span>
      </ProofChip>
    </div>
  )
}

function ProofChip({
  children,
  className,
  delay,
}: {
  children: React.ReactNode
  className?: string
  delay: number
}) {
  const reduced = useReducedMotion()
  return (
    <motion.div
      className={`absolute z-20 inline-flex items-baseline gap-1.5 rounded-sm border border-editorial-rule bg-editorial-bg px-3 py-2 font-editorial-sans text-[13px] shadow-[0_12px_30px_-16px_rgba(26,26,26,0.5)] ${className ?? ''}`}
      initial={reduced ? false : { opacity: 0, scale: 0.9, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ duration: 0.5, ease: EASE_OUT, delay }}
    >
      {children}
    </motion.div>
  )
}
