'use client'

import { Download, Link2, RefreshCw, Film } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import type { StudioAssetView, StudioJobView } from '@/lib/studio/types'
import { ui } from './theme'

/** Download, copy link, use as start frame / picture to edit, remix. Shared by the stage and the gallery. */
export function JobActions({
  job,
  asset,
  onUseAsInput,
  onRemix,
  compact = false,
}: {
  job: StudioJobView
  asset: StudioAssetView | null
  onUseAsInput: (asset: StudioAssetView) => void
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
      <button type="button" className={btn} onClick={() => onRemix(job)}>
        <RefreshCw className="h-4 w-4" /> Remix prompt
      </button>
    </div>
  )
}
