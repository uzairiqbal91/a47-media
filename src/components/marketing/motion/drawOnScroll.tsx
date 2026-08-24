'use client'

import { motion } from 'motion/react'
import { useReducedMotion } from '@/hooks/useReducedMotion'

export interface DrawOnScrollProps {
  /** SVG path `d` attributes, drawn in order with a slight stagger. */
  paths: string[]
  /** SVG viewBox, e.g. "0 0 600 300". */
  viewBox: string
  className?: string
  stroke?: string
  strokeWidth?: number
  /** Draw duration per path, ms (the design tokens and component contract chart line draw = 1500ms). */
  durationMs?: number
}

const EASE_OUT_SOFT: [number, number, number, number] = [0.2, 0, 0, 1]

/**
 * Draws SVG line-work left-to-right on scroll into view (stroke-dasharray
 * substitute via Framer `pathLength`). Replaces the paid DrawSVG plugin.
 * Under reduced motion the full paths render immediately.
 */
export function DrawOnScroll({
  paths,
  viewBox,
  className,
  stroke = 'currentColor',
  strokeWidth = 2,
  durationMs = 1500,
}: DrawOnScrollProps) {
  const reduced = useReducedMotion()

  return (
    <svg viewBox={viewBox} className={className} fill="none" aria-hidden="true">
      {paths.map((d, i) =>
        reduced ? (
          <path key={i} d={d} stroke={stroke} strokeWidth={strokeWidth} />
        ) : (
          <motion.path
            key={i}
            d={d}
            stroke={stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            initial={{ pathLength: 0 }}
            whileInView={{ pathLength: 1 }}
            viewport={{ once: true, margin: '0px 0px -10% 0px' }}
            transition={{ duration: durationMs / 1000, ease: EASE_OUT_SOFT, delay: i * 0.15 }}
          />
        )
      )}
    </svg>
  )
}
