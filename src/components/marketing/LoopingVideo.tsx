'use client'

import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { cn } from '@/lib/utils'

export interface LoopingVideoProps {
  src: string
  poster: string
  className?: string
}

/**
 * Muted, looping decorative video (e.g. a customer card loop) that plays only
 * while in view, and shows the poster still under reduced motion. preload is
 * metadata-only so several can sit on a page without eager downloads.
 */
export function LoopingVideo({ src, poster, className }: LoopingVideoProps) {
  const reduced = useReducedMotion()
  const ref = useRef<HTMLVideoElement>(null)
  const [inView, setInView] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { rootMargin: '0px 0px -10% 0px' }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    const v = ref.current
    if (!v || reduced) return
    if (inView) {
      const p = v.play()
      if (p && typeof p.catch === 'function') p.catch(() => {})
    } else {
      v.pause()
    }
  }, [inView, reduced])

  return (
    <video
      ref={ref}
      src={reduced ? undefined : src}
      poster={poster}
      muted
      loop
      playsInline
      preload="metadata"
      aria-hidden="true"
      className={cn('h-full w-full object-cover', className)}
    />
  )
}
