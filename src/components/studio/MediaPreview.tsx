'use client'

import { AudioLines, Play } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { StudioAssetView } from '@/lib/studio/types'
import { tintFor } from './theme'

/** A clip's measured length, top left: chips put their label along the bottom (ENG-838). */
function ClipLength({ seconds }: { seconds: number | null }) {
  if (!seconds) return null
  return (
    <span className="pointer-events-none absolute left-1.5 top-1.5 rounded bg-foreground/75 px-1 py-px text-[10px] font-medium leading-tight text-background">
      {Math.round(seconds)} s
    </span>
  )
}

/**
 * A picture or a clip from the bucket. Thumbnails in grids, the full file when `full`. A sound tile
 * always shows its length (it has nothing else to show); a video tile only with `showLength`, since
 * elsewhere the tile's length would be read as the result's.
 */
export function MediaPreview({
  asset,
  full = false,
  className,
  hoverPlay = false,
  showLength = false,
}: {
  asset: StudioAssetView | null
  full?: boolean
  className?: string
  hoverPlay?: boolean
  showLength?: boolean
}) {
  if (!asset) {
    return <div className={cn('flex items-center justify-center rounded-xl', tintFor('empty'), className)} />
  }
  if (asset.kind === 'audio') {
    // A sound clip (ENG-831) has no picture: a player when shown in full, a labelled tile otherwise.
    if (full) return <audio key={asset.id} src={asset.url} controls preload="metadata" className={cn('w-full', className)} />
    return (
      <div className={cn('relative flex items-center justify-center rounded-xl text-foreground/70', tintFor(asset.id), className)}>
        <AudioLines className="h-5 w-5" />
        <ClipLength seconds={asset.durationSeconds} />
      </div>
    )
  }
  if (asset.kind === 'video') {
    if (full) {
      return (
        <video
          key={asset.id}
          src={asset.url}
          poster={asset.thumbnailUrl ?? undefined}
          controls
          playsInline
          preload="metadata"
          className={cn('h-full w-full rounded-xl bg-black object-contain', className)}
        />
      )
    }
    return (
      <div className={cn('relative overflow-hidden rounded-xl', tintFor(asset.id), className)}>
        {hoverPlay ? (
          <video
            src={asset.url}
            poster={asset.thumbnailUrl ?? undefined}
            muted
            loop
            playsInline
            preload="none"
            className="h-full w-full object-cover"
            onMouseEnter={(e) => void e.currentTarget.play().catch(() => undefined)}
            onMouseLeave={(e) => {
              e.currentTarget.pause()
              e.currentTarget.currentTime = 0
            }}
          />
        ) : asset.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={asset.thumbnailUrl} alt="" className="h-full w-full object-cover" />
        ) : null}
        <span className="pointer-events-none absolute left-1/2 top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-background bg-foreground/80 text-background">
          <Play className="h-4 w-4 fill-current" />
        </span>
        {showLength ? <ClipLength seconds={asset.durationSeconds} /> : null}
      </div>
    )
  }
  if (full) {
    // The stage gives no fixed height, so the picture must size itself to the box, never the box to it.
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={asset.url} alt="" className={cn('max-h-full max-w-full rounded-xl object-contain', className)} />
    )
  }
  return (
    <div className={cn('overflow-hidden rounded-xl', tintFor(asset.id), className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={asset.thumbnailUrl ?? asset.url} alt="" className="h-full w-full object-cover" />
    </div>
  )
}
