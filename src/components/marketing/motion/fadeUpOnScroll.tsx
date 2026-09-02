'use client'

import type { ReactNode } from 'react'
import { motion } from 'motion/react'
import { useReducedMotion } from '@/hooks/useReducedMotion'

export interface FadeUpOnScrollProps {
  children: ReactNode
  className?: string
  /** Travel distance in px (the design tokens and component contract section enter = 20px). */
  y?: number
  delayMs?: number
  durationMs?: number
}

const EASE_OUT_SOFT: [number, number, number, number] = [0.2, 0, 0, 1]

/**
 * Fades + slides content up on first scroll into view. Under reduced motion the
 * end-state renders immediately (no tween scheduled) — AE4.
 */
export function FadeUpOnScroll({
  children,
  className,
  y = 24,
  delayMs = 0,
  durationMs = 600,
}: FadeUpOnScrollProps) {
  const reduced = useReducedMotion()

  if (reduced) {
    return (
      <div data-motion="fade-up" className={className}>
        {children}
      </div>
    )
  }

  return (
    <motion.div
      data-motion="fade-up"
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '0px 0px -10% 0px' }}
      transition={{ duration: durationMs / 1000, delay: delayMs / 1000, ease: EASE_OUT_SOFT }}
    >
      {children}
    </motion.div>
  )
}
