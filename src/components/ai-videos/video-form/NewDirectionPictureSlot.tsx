'use client'

/**
 * A47 New Direction · one photo on the video panel (Figma Video V01).
 * Empty means the video comes from the prompt. One photo animates that photo.
 */

import { useRef } from 'react'
import { ImagePlus, Plus, X } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { PlainButton } from '@/components/ui/plain-button'

const ACCEPT = 'image/jpeg,image/png,image/webp'

export function NewDirectionPictureSlot({
  url,
  fileName,
  uploading,
  disabled,
  onPick,
  onClear,
}: {
  url: string | null
  fileName: string | null
  uploading: boolean
  disabled?: boolean
  onPick: (file: File) => void
  onClear: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const open = () => inputRef.current?.click()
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
        aria-label="Photo file"
        disabled={busy}
        onChange={handleChange}
      />
      {url ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={fileName || 'Photo'} className="size-11 shrink-0 rounded-lg object-cover" />
          <span className="type-label-md min-w-0 flex-1 truncate text-foreground">{fileName || 'Photo'}</span>
          <PlainButton
            type="button"
            onClick={open}
            disabled={busy}
            aria-label="Replace photo"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-foreground hover:bg-muted disabled:opacity-40"
          >
            {uploading ? <Spinner className="size-4" /> : <Plus className="size-4" aria-hidden="true" />}
          </PlainButton>
          <PlainButton
            type="button"
            onClick={onClear}
            disabled={busy}
            aria-label="Remove photo"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-foreground hover:bg-muted disabled:opacity-40"
          >
            <X className="size-4" aria-hidden="true" />
          </PlainButton>
        </>
      ) : (
        <PlainButton
          type="button"
          onClick={open}
          disabled={busy}
          className="flex h-11 min-w-0 flex-1 items-center gap-3 rounded-xl border border-dashed border-border px-2 text-left text-foreground hover:border-primary/50 disabled:opacity-40"
        >
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
            {uploading ? <Spinner className="size-4" /> : <ImagePlus className="size-4" aria-hidden="true" />}
          </span>
          <span className="type-label-md min-w-0 flex-1 truncate">Add a photo</span>
          <Plus className="size-4 shrink-0" aria-hidden="true" />
        </PlainButton>
      )}
    </div>
  )
}
