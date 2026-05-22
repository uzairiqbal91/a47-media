'use client'

import { useEffect, useState } from 'react'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { AGENT_MEDIA_BASE } from './editorial/constants'

/**
 * Hero loop: the ~20s branded explainer animation (source detection → verify →
 * multi-format) shown crisp beside the headline. Its background is editorial
 * cream, so it sits borderless and reads as part of the hero rather than a boxed
 * video. Falls back to the poster still under reduced motion or a data-saver
 * connection. Decorative — aria-hidden.
 */
export function HeroLoop() {
  const reduced = useReducedMotion()
  const [mounted, setMounted] = useState(false)
  const [saveData, setSaveData] = useState(false)

  useEffect(() => {
    const conn = (navigator as unknown as { connection?: { saveData?: boolean } }).connection
    if (conn?.saveData) setSaveData(true)
    setMounted(true)
  }, [])

  const poster = `${AGENT_MEDIA_BASE}/hero-poster.jpg`
  // Render the poster on the server and on the first client paint, then reveal
  // the video after mount for motion-OK, non-data-saver users. The motion
  // preference is only known client-side, so gating on `mounted` keeps server
  // and first-render markup identical and avoids a reduced-motion hydration swap.
  const showVideo = mounted && !reduced && !saveData

  return (
    <div
      className="mx-auto w-full max-w-[560px] overflow-hidden rounded-sm border border-editorial-rule lg:max-w-none"
      aria-hidden="true"
    >
      {showVideo ? (
        <video
          src={`${AGENT_MEDIA_BASE}/hero-loop.mp4`}
          poster={poster}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          className="h-auto w-full object-contain"
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={poster} alt="" className="h-auto w-full object-contain" />
      )}
    </div>
  )
}
