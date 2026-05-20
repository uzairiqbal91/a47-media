'use client'

import { useEffect, useState } from 'react'
import { cn } from '@/lib/utils'
import { CAL_BOOKING_URL } from './editorial/constants'

// Hide the sticky CTA once the user is within this many px of the footer, so it
// doesn't overlap the footer's own CTA (brief §4).
const FOOTER_GAP_PX = 200

export interface StickyCTAProps {
  label?: string
}

/**
 * Persistent "Book a paid pilot" CTA. Appears after the user scrolls past the
 * hero (one viewport), hides near the footer. Top-right on desktop, bottom-center
 * on mobile (clearing the iOS/Android system UI via safe-area-inset, ≥44px target).
 * Fades 200ms; the fade is a CSS transition so reduced-motion zeroes it globally.
 */
export function StickyCTA({ label = 'Book a paid pilot' }: StickyCTAProps) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    function onScroll() {
      const scrollY = window.scrollY
      const viewportH = window.innerHeight
      const docH = document.documentElement.scrollHeight
      const pastHero = scrollY > viewportH
      const nearFooter = docH - (scrollY + viewportH) < FOOTER_GAP_PX
      setVisible(pastHero && !nearFooter)
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [])

  return (
    <a
      href={CAL_BOOKING_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
      data-visible={visible}
      className={cn(
        'fixed z-50 inline-flex min-h-[44px] items-center justify-center rounded-sm bg-editorial-rust px-5 py-3 font-editorial-sans text-[14px] font-medium text-white shadow-sm transition-opacity duration-200 hover:bg-editorial-rust-hover',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-editorial-rust focus-visible:ring-offset-2 focus-visible:ring-offset-editorial-bg',
        // bottom-center on mobile (clears system UI); top-right on desktop
        'bottom-[calc(1rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2',
        'lg:bottom-auto lg:left-auto lg:right-6 lg:top-24 lg:translate-x-0',
        visible ? 'opacity-100' : 'pointer-events-none opacity-0'
      )}
    >
      {label}
    </a>
  )
}
