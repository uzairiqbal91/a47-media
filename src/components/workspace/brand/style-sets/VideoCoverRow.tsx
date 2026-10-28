'use client'

import { useEffect, useState } from 'react'
import { Play } from 'lucide-react'
import { Switch } from '@/components/ui/switch'

/** ENG-1564 — the "Video" mark on a cover slide that opens on a clip. */
export function VideoMark() {
  return (
    <span className="type-micro absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded-sm bg-foreground/80 px-1.5 py-0.5 font-semibold text-background" data-testid="video-mark">
      <Play className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
      Video
    </span>
  )
}

/**
 * ENG-1564 — "Video cover" in a saved set's modal on Styles (Fish's ENG-1557 board): a generated
 * carousel set's matching video cover (ENG-1549), with the cover the engine would paint while on.
 */
export function VideoCoverRow({
  workspaceId,
  setId,
  on,
  disabled,
  onChange,
}: {
  workspaceId: string
  setId: string
  on: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <div className="flex flex-col gap-2.5 border-t border-border pt-3" data-testid="video-cover-row">
      <label className="flex cursor-pointer items-center gap-3">
        <span className="type-label-md flex-1 font-semibold text-foreground">Video cover</span>
        <Switch checked={on} onCheckedChange={onChange} disabled={disabled} aria-label="Video cover" data-testid="video-cover-switch" />
      </label>
      {/* Mounted only while on, and keyed by set: each time it is switched on the cover is drawn afresh. */}
      {on && <CoverPreview key={setId} workspaceId={workspaceId} setId={setId} />}
    </div>
  )
}

function CoverPreview({ workspaceId, setId }: { workspaceId: string; setId: string }) {
  const [cover, setCover] = useState<{ url: string | null; error: string | null } | null>(null)

  useEffect(() => {
    let live = true
    fetch(`/api/w/${workspaceId}/brand-kit/style-sets/${setId}/video-cover-preview`)
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { cover?: string; error?: string }
        if (!live) return
        setCover(res.ok && data.cover ? { url: data.cover, error: null } : { url: null, error: data.error || 'The cover could not be drawn.' })
      })
      .catch(() => { if (live) setCover({ url: null, error: 'The cover could not be drawn.' }) })
    return () => { live = false }
  }, [workspaceId, setId])

  return (
    <span className="relative block aspect-[3/4] w-[96px] overflow-hidden rounded-md border border-border bg-muted" data-testid="video-cover-preview">
      {cover?.url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover.url} alt="Video cover" className="h-full w-full object-cover" />
      )}
      {!cover && <span className="absolute inset-0 animate-pulse bg-muted motion-reduce:animate-none" aria-hidden="true" />}
      {cover?.url && <VideoMark />}
      {cover?.error && <span className="type-micro absolute inset-0 flex items-center p-2 text-center text-muted-foreground">{cover.error}</span>}
    </span>
  )
}
