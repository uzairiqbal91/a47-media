'use client'

/**
 * A47 New Direction · Use-case card (Figma 26:424), Home "A good place to start". Recipes, ticket 94.
 * Goes to: src/components/home/use-case-card.tsx
 * Replaces: nothing 1:1. Today's Home is one InspirationGallery (src/components/dashboard/InspirationGallery.tsx);
 *           the new Home splits it into use-case rails. The recipe sheet it opens stays
 *           InspirationVariationSheet until the recipe screens are drawn.
 *
 * Cover 142 high (radius/card, cover-cropped) · title (title/md) + → (16) with 4 px on top · one line
 * (body/sm, text/on-stage-muted, 2 lines max). Gap 8. Four across on Home at 1440 (flex, gap 12).
 * The whole card opens that rail's recipes (Figma). Press .97; focus ring accent/on-stage.
 * TBC: hover (none drawn). The 4 / 5-up rail rule at other widths (README says "Home rails 4 / 5-up").
 * Edge case: hide a rail that has no items; never render an empty rail title (README).
 */

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface UseCaseCardProps {
  title: string
  line: string
  coverSrc: string
  /** Muted looping preview. The still cover stays underneath until the file plays. */
  videoSrc?: string
  /** Above-the-fold covers should be eager so the title does not paint ahead of the photo. */
  coverLoading?: 'eager' | 'lazy'
  href?: string
  onOpen?: () => void
  className?: string
}

function CardVideo({ src, poster }: { src: string; poster: string }) {
  const [ready, setReady] = useState(false)
  const reveal = (video: HTMLVideoElement) => {
    if (video.error || video.videoWidth === 0) {
      setReady(false)
      return
    }
    setReady(true)
  }
  return (
    <video
      aria-hidden="true"
      src={src}
      poster={poster || undefined}
      autoPlay
      muted
      loop
      playsInline
      preload="metadata"
      onLoadedData={(event) => reveal(event.currentTarget)}
      onPlaying={(event) => reveal(event.currentTarget)}
      onError={() => setReady(false)}
      className={cn('absolute inset-0 size-full object-cover', ready ? '' : 'invisible')}
    />
  )
}

export function UseCaseCard({ title, line, coverSrc, videoSrc, coverLoading = 'lazy', href, onOpen, className }: UseCaseCardProps) {
  const classes = cn(
    'a47-press flex w-full min-w-0 flex-col gap-2 rounded-card text-left',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-accent focus-visible:ring-offset-2 focus-visible:ring-offset-stage',
    className,
  )
  const content: ReactNode = (
    <>
      <span className="relative block h-[142px] w-full overflow-hidden rounded-card bg-stage-card">
        {coverSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={coverSrc} alt="" loading={coverLoading} decoding="async" className="absolute inset-0 size-full object-cover" />
        ) : null}
        {videoSrc ? <CardVideo src={videoSrc} poster={coverSrc} /> : null}
      </span>
      <span className="flex items-center gap-1 pt-1 text-stage-foreground">
        <span className="type-title-md truncate">{title}</span>
        <ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
      </span>
      <span className="type-body-sm line-clamp-2 text-stage-muted">{line}</span>
    </>
  )

  if (href) {
    return (
      <Link href={href} className={classes}>
        {content}
      </Link>
    )
  }
  return (
    <button type="button" onClick={onOpen} className={classes}>
      {content}
    </button>
  )
}
