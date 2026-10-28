'use client'

import { Download, Film, FastForward, Link2, RefreshCw, Scissors } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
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
  const fit = cn(ui.fit, compact ? 'px-3' : '')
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
        <Button
          type="button"
          kind="secondary"
          className={fit}
          onClick={() => {
            void navigator.clipboard.writeText(asset.url).then(() => toast('Link copied. It works for 7 days.'))
          }}
        >
          <Link2 className="h-4 w-4" /> Copy link
        </Button>
      ) : null}
      {asset && asset.kind === 'image' ? (
        <Button type="button" kind="secondary" className={fit} onClick={() => onUseAsInput(asset)}>
          <Film className="h-4 w-4" /> Use as start frame
        </Button>
      ) : null}
      {asset && canEditVideo(asset) ? (
        <>
          <Button type="button" kind="secondary" className={fit} onClick={() => onUseAsInput(asset, 'edit')}>
            <Scissors className="h-4 w-4" /> Edit
          </Button>
          <Button type="button" kind="secondary" className={fit} onClick={() => onUseAsInput(asset, 'extend')}>
            <FastForward className="h-4 w-4" /> Extend
          </Button>
        </>
      ) : null}
      <Button type="button" kind="secondary" className={fit} onClick={() => onRemix(job)}>
        <RefreshCw className="h-4 w-4" /> Remix prompt
      </Button>
    </div>
  )
}
