'use client'

import { useEffect, useRef, type ReactNode } from 'react'

export function ParallaxWrapper({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const rafId = useRef(0)

  useEffect(() => {
    const isDesktop = window.matchMedia('(min-width: 768px)').matches
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!isDesktop || prefersReducedMotion) return

    const handleScroll = () => {
      cancelAnimationFrame(rafId.current)
      rafId.current = requestAnimationFrame(() => {
        if (!ref.current) return
        const sections = ref.current.querySelectorAll('[data-parallax]')
        sections.forEach((el) => {
          const rect = el.getBoundingClientRect()
          const speed = parseFloat((el as HTMLElement).dataset.parallax || '0.1')
          const yPos = -(rect.top * speed)
          ;(el as HTMLElement).style.transform = `translateY(${yPos}px)`
        })
      })
    }
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', handleScroll)
      cancelAnimationFrame(rafId.current)
    }
  }, [])

  return (
    <div className="overflow-hidden" ref={ref}>
      {children}
    </div>
  )
}
