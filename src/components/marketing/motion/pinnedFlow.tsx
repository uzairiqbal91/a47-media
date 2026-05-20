'use client'

import { type ReactNode, useRef } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { useGSAP } from '@gsap/react'
import { useReducedMotion } from '@/hooks/useReducedMotion'

// Register once, client-only. Guarded so SSR/module import never touches the
// browser-only ScrollTrigger registration path.
let registered = false
function ensureRegistered() {
  if (!registered && typeof window !== 'undefined') {
    gsap.registerPlugin(useGSAP, ScrollTrigger)
    registered = true
  }
}

export interface PinnedFlowProps {
  children: ReactNode
  className?: string
  /** Pin scroll distance per step, as a % of the trigger height. */
  stepDistancePct?: number
}

/**
 * Pins a section and scrubs its `[data-pin-step]` children into focus as the
 * user scrolls (the hero workflow sequence). GSAP + ScrollTrigger — the only
 * scrub-driven recipe that needs GSAP; everything else uses Framer Motion.
 * Under reduced motion no ScrollTrigger is created and all steps render visible.
 */
export function PinnedFlow({ children, className, stepDistancePct = 100 }: PinnedFlowProps) {
  ensureRegistered()
  const reduced = useReducedMotion()
  const container = useRef<HTMLDivElement>(null)

  useGSAP(
    () => {
      if (reduced || typeof window === 'undefined') return
      const steps = gsap.utils.toArray<HTMLElement>('[data-pin-step]')
      if (steps.length === 0) return

      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: container.current,
          start: 'top top',
          end: `+=${stepDistancePct * steps.length}%`,
          scrub: true,
          pin: true,
        },
      })

      steps.forEach((step, i) => {
        tl.fromTo(
          step,
          { autoAlpha: i === 0 ? 1 : 0.25 },
          { autoAlpha: 1, ease: 'none' },
          i
        )
      })
    },
    { scope: container, dependencies: [reduced, stepDistancePct] }
  )

  return (
    <div ref={container} className={className} data-motion="pinned-flow">
      {children}
    </div>
  )
}
