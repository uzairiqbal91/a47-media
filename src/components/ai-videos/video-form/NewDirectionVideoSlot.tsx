'use client'

/**
 * A47 New Direction · "Add a video" under the photo slot (ENG-1729).
 * Picking a clip moves Wan 3.0 to Reference mode, where the clip is a reference video.
 */

import { useRef } from 'react'
import { Film, Plus } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'

const ACCEPT = 'video/mp4,video/quicktime'

export function NewDirectionVideoSlot({
  uploading,
  disabled,
  onPick,
}: {
  uploading: boolean
  disabled?: boolean
  onPick: (file: File) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const busy = disabled || uploading

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) onPick(file)
  }

  return (
    <div className="flex items-center gap-3">
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        aria-label="Video file"
        disabled={busy}
        onChange={handleChange}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        className="flex h-11 min-w-0 flex-1 items-center gap-3 rounded-xl border border-dashed border-border px-2 text-left text-foreground hover:border-primary/50 disabled:opacity-40"
      >
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
          {uploading ? <Spinner className="size-4" /> : <Film className="size-4" aria-hidden="true" />}
        </span>
        <span className="type-label-md min-w-0 flex-1 truncate">Add a video</span>
        <Plus className="size-4 shrink-0" aria-hidden="true" />
      </button>
    </div>
  )
}
