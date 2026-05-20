'use client'

import { type ReactNode, useRef } from 'react'
import { motion, useScroll, useTransform } from 'motion/react'
import { useReducedMotion } from '@/hooks/useReducedMotion'

export interface ParallaxProps {
  children: ReactNode
  className?: string
  /** Vertical travel in px across the element's viewport pass. */
  distance?: number
}

/**
 * Subtle vertical parallax tied to scroll progress. Animates `transform` only.
 * Under reduced motion the content sits still (no transform).
 */
export function Parallax({ children, className, distance = 60 }: ParallaxProps) {
  const reduced = useReducedMotion()
  const ref = useRef<HTMLDivElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] })
  const y = useTransform(scrollYProgress, [0, 1], [distance, -distance])

  if (reduced) {
    return (
      <div ref={ref} className={className} data-motion="parallax">
        {children}
      </div>
    )
  }

  return (
    <motion.div ref={ref} className={className} style={{ y }} data-motion="parallax">
      {children}
    </motion.div>
  )
}
