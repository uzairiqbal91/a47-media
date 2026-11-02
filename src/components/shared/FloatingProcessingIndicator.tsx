'use client'

import { useState, useEffect, useRef } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { PlainButton } from '@/components/ui/plain-button'

interface FloatingProcessingIndicatorProps {
  /** Number of items currently processing */
  processingCount: number
  /** Ref to the scrollable gallery container */
  galleryRef: React.RefObject<HTMLDivElement | null>
  /** CSS selector for processing card elements inside the gallery */
  processingSelector: string
}

export function FloatingProcessingIndicator({
  processingCount,
  galleryRef,
  processingSelector,
}: FloatingProcessingIndicatorProps) {
  const [anyVisible, setAnyVisible] = useState(true)
  const visibleSetRef = useRef(new Set<Element>())

  useEffect(() => {
    if (processingCount === 0) {
      setAnyVisible(true)
      visibleSetRef.current.clear()
      return
    }

    const gallery = galleryRef.current
    if (!gallery) return

    visibleSetRef.current.clear()

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            visibleSetRef.current.add(entry.target)
          } else {
            visibleSetRef.current.delete(entry.target)
          }
        })
        setAnyVisible(visibleSetRef.current.size > 0)
      },
      { root: gallery, threshold: 0.1 }
    )

    // Use requestAnimationFrame to ensure DOM has flushed after state update
    requestAnimationFrame(() => {
      const cards = gallery.querySelectorAll(processingSelector)
      if (cards.length === 0) {
        setAnyVisible(true)
        return
      }
      cards.forEach(card => observer.observe(card))
    })

    return () => observer.disconnect()
  }, [processingCount, galleryRef, processingSelector])

  if (processingCount === 0 || anyVisible) return null

  function scrollToTop() {
    galleryRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <PlainButton
      type="button"
      onClick={scrollToTop}
      className="absolute top-16 right-4 z-[25] flex items-center gap-2 rounded-full bg-card border border-border shadow-lg px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors"
    >
      <Spinner className="h-3 w-3" />
      {processingCount} generating...
    </PlainButton>
  )
}
