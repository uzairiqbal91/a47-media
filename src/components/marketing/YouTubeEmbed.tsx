'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'

/**
 * Inline YouTube embed with a lightweight facade: shows the video thumbnail + a
 * play button and only loads YouTube's iframe on click, so the page stays fast.
 * youtube.com is already allowed in the CSP frame-src (see next.config.js).
 */
export function YouTubeEmbed({
  id,
  title,
  className,
}: {
  id: string
  title: string
  className?: string
}) {
  const [playing, setPlaying] = useState(false)

  return (
    <div
      className={cn(
        'relative aspect-video w-full overflow-hidden rounded-sm border border-editorial-rule bg-editorial-ink',
        className,
      )}
    >
      {playing ? (
        <iframe
          src={`https://www.youtube.com/embed/${id}?autoplay=1&rel=0&modestbranding=1`}
          title={title}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          className="absolute inset-0 h-full w-full"
        />
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          aria-label={`Play video: ${title}`}
          className="group absolute inset-0 h-full w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-editorial-rust focus-visible:ring-offset-2 focus-visible:ring-offset-editorial-bg"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`https://i.ytimg.com/vi/${id}/hqdefault.jpg`}
            alt={title}
            className="absolute inset-0 h-full w-full object-cover"
            loading="lazy"
            decoding="async"
          />
          <span className="absolute inset-0 bg-editorial-ink/25 transition-colors group-hover:bg-editorial-ink/10" />
          <span className="absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-editorial-rust text-white shadow-lg transition-transform duration-200 group-hover:scale-105">
            <svg viewBox="0 0 24 24" className="ml-1 h-7 w-7" fill="currentColor" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
          </span>
        </button>
      )}
    </div>
  )
}
