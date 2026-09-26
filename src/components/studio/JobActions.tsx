'use client'

import { Download, Film, FastForward, Link2, RefreshCw, Scissors } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { CLIP_MAX_SECONDS } from '@/lib/studio/clips'
import type { StudioAssetView, StudioJobView } from '@/lib/studio/types'
import { ui } from './theme'

/** A video Seedance can edit or extend: measured, and no longer than it takes (ENG-832). */
export function canEditVideo(asset: StudioAssetView): boolean {
  return asset.kind === 'video' && asset.durationSeconds !== null && asset.durationSeconds <= CLIP_MAX_SECONDS + 0.5
}

/** Download, copy link, use as start frame, edit or extend a video, remix. Shared by the stage and the gallery. */
export function JobActions({
  job,
  asset,
  onUseAsInput,
  onRemix,
  compact = false,
}: {
  job: StudioJobView
  asset: StudioAssetView | null
  onUseAsInput: (asset: StudioAssetView, role?: 'start' | 'edit' | 'extend') => void
  onRemix: (job: StudioJobView) => void
  compact?: boolean
}) {
  const btn = cn(ui.button, compact ? 'px-3 py-2' : '')
  return (
    <div className={cn('flex flex-wrap gap-2', compact ? 'grid grid-cols-2' : '')}>
      {asset ? (
        <a href={asset.url} download className={cn(compact ? ui.buttonInk : btn, 'justify-center')}>
          <Download className="h-4 w-4" /> Download
        </a>
      ) : null}
      {asset && job.extensionPart ? (
        // An extension's result is the whole video; its new seconds alone stay one click away (ENG-844).
        <a href={job.extensionPart.url} download className={cn(btn, 'justify-center')}>
          <Download className="h-4 w-4" /> New part only
        </a>
      ) : null}
      {asset ? (
        <button
          type="button"
          className={btn}
          onClick={() => {
            void navigator.clipboard.writeText(asset.url).then(() => toast('Link copied. It works for 7 days.'))
          }}
        >
          <Link2 className="h-4 w-4" /> Copy link
        </button>
      ) : null}
      {asset && asset.kind === 'image' ? (
        <button type="button" className={btn} onClick={() => onUseAsInput(asset)}>
          <Film className="h-4 w-4" /> Use as start frame
        </button>
      ) : null}
      {asset && canEditVideo(asset) ? (
        <>
          <button type="button" className={btn} onClick={() => onUseAsInput(asset, 'edit')}>
            <Scissors className="h-4 w-4" /> Edit
          </button>
          <button type="button" className={btn} onClick={() => onUseAsInput(asset, 'extend')}>
            <FastForward className="h-4 w-4" /> Extend
          </button>
        </>
      ) : null}
      <button type="button" className={btn} onClick={() => onRemix(job)}>
        <RefreshCw className="h-4 w-4" /> Remix prompt
      </button>
    </div>
  )
}
