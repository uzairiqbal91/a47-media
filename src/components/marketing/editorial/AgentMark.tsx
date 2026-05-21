'use client'

import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { AGENT_MEDIA_BASE } from './constants'

export interface AgentMarkProps {
  /** Agent slug — drives `${slug}.webp` (static) and `${slug}-anim.mp4` (loop). */
  slug: string
  name: string
  className?: string
}

/**
 * The six-agent identity mark. Shows the static PNG, then crossfades to the
 * looping animation on hover (pointer devices) or when scrolled into view
 * (touch devices, where there's no hover). The video is only mounted once
 * activated (lazy). If the animation fails to load, the static mark stays
 * (no error UI). Reduced motion / no-video → just the static mark.
 */
export function AgentMark({ slug, name, className }: AgentMarkProps) {
  const reduced = useReducedMotion()
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [hovered, setHovered] = useState(false)
  const [inView, setInView] = useState(false)
  const [isTouch, setIsTouch] = useState(false)
  const [canPlay, setCanPlay] = useState(false)
  const [failed, setFailed] = useState(false)
  const [activated, setActivated] = useState(false)

  useEffect(() => {
    setIsTouch(window.matchMedia('(hover: none)').matches)
  }, [])

  // Mobile/touch: play when scrolled into view.
  useEffect(() => {
    if (!isTouch) return
    const el = containerRef.current
    if (!el) return
    const io = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { rootMargin: '0px 0px -20% 0px' }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [isTouch])

  const active = !failed && !reduced && (hovered || (isTouch && inView))

  // Mount the video lazily on first activation; keep it mounted afterwards.
  useEffect(() => {
    if (active) setActivated(true)
  }, [active])

  // Drive play/pause from `active` once the video exists.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (active) {
      const p = video.play()
      if (p && typeof p.catch === 'function') p.catch(() => {})
    } else {
      video.pause()
    }
  }, [active, activated])

  return (
    <div
      ref={containerRef}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={cn('relative aspect-square w-16 overflow-hidden', className)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`${AGENT_MEDIA_BASE}/${slug}.webp`}
        alt={`${name} agent mark`}
        className="absolute inset-0 h-full w-full object-contain"
        loading="lazy"
        decoding="async"
      />
      {activated && !failed && (
        <video
          ref={videoRef}
          src={`${AGENT_MEDIA_BASE}/${slug}-anim.mp4`}
          muted
          loop
          playsInline
          preload="none"
          aria-hidden="true"
          onCanPlay={() => setCanPlay(true)}
          onError={() => setFailed(true)}
          className={cn(
            'absolute inset-0 h-full w-full object-contain transition-opacity duration-300',
            active && canPlay ? 'opacity-100' : 'opacity-0'
          )}
        />
      )}
    </div>
  )
}
