'use client'

import { useEffect, useRef, useState } from 'react'
import { animate, useInView } from 'motion/react'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { formatCount, type FormatCountOptions } from './formatCount'
import { hasPlayed, markPlayed } from './sessionOnce'

export interface CountUpProps extends FormatCountOptions {
  /** Target value to count up to. */
  value: number
  /** Animation duration in ms (the design tokens and component contract narrative = 1200ms). */
  durationMs?: number
  className?: string
  /** Stable id for the once-per-session guard. Defaults to value+affixes. */
  id?: string
}

// ease-out-soft — the design tokens and component contract
const EASE_OUT_SOFT: [number, number, number, number] = [0.2, 0, 0, 1]

/**
 * Counts from 0 to `value` once, when scrolled into view. Honors reduced motion
 * (renders the final value immediately) and never re-animates within a session.
 */
export function CountUp({
  value,
  durationMs = 1200,
  className,
  id,
  suffix,
  prefix,
  locale,
}: CountUpProps) {
  const reduced = useReducedMotion()
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true, margin: '0px 0px -10% 0px' })
  const key = id ?? `${prefix ?? ''}|${value}|${suffix ?? ''}`
  const alreadyPlayed = typeof window !== 'undefined' && hasPlayed(key)
  // Resting state is ALWAYS the final value, so a proof stat can never render as
  // "0+" (SSR, no-JS, a missed IntersectionObserver, or a fast scroll-past). The
  // count-up is pure enhancement: it only drops to 0 and animates up at the moment
  // the stat first scrolls into view, then lands back on the real value.
  const [display, setDisplay] = useState<number>(value)
  const startedRef = useRef(false)

  useEffect(() => {
    if (reduced || alreadyPlayed) {
      setDisplay(value)
      return
    }
    if (!inView || startedRef.current) return
    startedRef.current = true
    setDisplay(0)
    const controls = animate(0, value, {
      duration: durationMs / 1000,
      ease: EASE_OUT_SOFT,
      onUpdate: (v) => setDisplay(v),
    })
    markPlayed(key)
    return () => controls.stop()
  }, [inView, reduced, alreadyPlayed, value, durationMs, key])

  return (
    <span ref={ref} className={className} data-stat>
      {formatCount(display, { suffix, prefix, locale })}
    </span>
  )
}
