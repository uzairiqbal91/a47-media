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
          className="h-full w-full object-cover"
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={poster} alt="" className="h-full w-full object-cover" />
      )}
      {/* Cream scrim — text sits on the left where the wash is heaviest. */}
      <div className="absolute inset-0 bg-gradient-to-r from-editorial-bg via-editorial-bg/90 to-editorial-bg/45" />
      <div className="absolute inset-0 bg-editorial-bg/25" />
    </div>
  )
}
