'use client'

import { useEffect, useState } from 'react'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { AGENT_MEDIA_BASE } from './editorial/constants'

/**
 * Hero background: the 10s loop video under a cream scrim for text legibility.
 * Falls back to the poster still under reduced motion or a data-saver
 * connection (brief §7 preload strategy). Decorative — aria-hidden.
 */
export function HeroVideoBackground() {
  const reduced = useReducedMotion()
  const [saveData, setSaveData] = useState(false)

  useEffect(() => {
    const conn = (navigator as unknown as { connection?: { saveData?: boolean } }).connection
    if (conn?.saveData) setSaveData(true)
  }, [])

  const poster = `${AGENT_MEDIA_BASE}/hero-poster.jpg`
  const showVideo = !reduced && !saveData

  return (
    <div className="absolute inset-0 overflow-hidden" aria-hidden="true">
      {showVideo ? (
        <video
          src={`${AGENT_MEDIA_BASE}/hero-loop.mp4`}
          poster={poster}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          className="h-full w-full scale-110 object-cover blur-lg"
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={poster} alt="" className="h-full w-full scale-110 object-cover blur-lg" />
      )}
      {/* Cream scrim — heavy wash so the headline never collides with text baked
          into the background loop; lightest at the far right where no copy sits. */}
      <div className="absolute inset-0 bg-gradient-to-r from-editorial-bg via-editorial-bg/95 to-editorial-bg/70" />
      <div className="absolute inset-0 bg-editorial-bg/30" />
    </div>
  )
}
