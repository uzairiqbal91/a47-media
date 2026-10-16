'use client'

import { useEffect, useRef, useState } from 'react'

export function ScrollReveal({ className, children }: { className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const root = ref.current
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (!root || preference.matches || !('IntersectionObserver' in window)) return

    const targets = [...root.querySelectorAll<HTMLElement>('[data-scroll-reveal]')]
    const reveal = (target: HTMLElement) => {
      target.dataset.revealState = 'visible'
      observer.unobserve(target)
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) reveal(entry.target as HTMLElement)
        }
      },
      { threshold: 0.1, rootMargin: '0px 0px -32px 0px' },
    )

    for (const target of targets) {
      // Only arm content below the fold; hydration must not hide something already being read.
      if (target.getBoundingClientRect().top < window.innerHeight) continue
      target.dataset.revealState = 'pending'
      observer.observe(target)
    }

    const revealFocused = (event: FocusEvent) => {
      if (!(event.target instanceof Node)) return
      for (const target of targets) {
        if (target.contains(event.target)) reveal(target)
      }
    }
    const revealAll = () => {
      if (preference.matches) {
        targets.forEach(reveal)
        observer.disconnect()
      }
    }
    root.addEventListener('focusin', revealFocused)
    preference.addEventListener('change', revealAll)
    return () => {
      observer.disconnect()
      root.removeEventListener('focusin', revealFocused)
      preference.removeEventListener('change', revealAll)
      targets.forEach((target) => delete target.dataset.revealState)
    }
  }, [])

  return <div ref={ref} className={className}>{children}</div>
}

// Plays the numbers' chart and count-up once, when the block scrolls into view. The server HTML
// shows the finished charts, so the figures read fine without JavaScript or with reduced motion.
export function PlayInView({ className, children }: { className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'idle' | 'armed' | 'play'>('idle')

  useEffect(() => {
    const el = ref.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (!('IntersectionObserver' in window)) return
    setState('armed')
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setState('play')
          io.disconnect()
        }
      },
      { threshold: 0.35 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <div ref={ref} className={className} data-anim={state}>
      {children}
    </div>
  )
}
