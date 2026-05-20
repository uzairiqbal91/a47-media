'use client'

import type { ReactNode } from 'react'
import { motion } from 'motion/react'
import { useReducedMotion } from '@/hooks/useReducedMotion'

export interface MarqueeProps {
  children: ReactNode
  className?: string
  /** Seconds for one full loop. */
  durationSec?: number
}

/**
 * Continuous horizontal marquee (e.g. customer logo strip). Duplicates content
 * and animates x from 0 to -50% for a seamless loop. Under reduced motion the
 * content is static (no scroll), clipped to the container.
 */
export function Marquee({ children, className, durationSec = 24 }: MarqueeProps) {
  const reduced = useReducedMotion()

  if (reduced) {
    return (
      <div className={className} style={{ display: 'flex', overflow: 'hidden' }} data-motion="marquee">
        <div style={{ display: 'flex', flexShrink: 0 }}>{children}</div>
      </div>
    )
  }

  return (
    <div className={className} style={{ display: 'flex', overflow: 'hidden' }} data-motion="marquee">
      <motion.div
        style={{ display: 'flex', flexShrink: 0 }}
        animate={{ x: ['0%', '-50%'] }}
        transition={{ duration: durationSec, ease: 'linear', repeat: Infinity }}
      >
        {children}
        {children}
      </motion.div>
    </div>
  )
}
