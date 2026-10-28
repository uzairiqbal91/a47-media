'use client'

import { useRef } from 'react'
import { ImagePlus, X as XIcon } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { PlainButton } from '@/components/ui/plain-button'

interface FrameUploadSlotProps {
  label: string
  url: string | null
  isUploading: boolean
  onUpload: (file: File) => void | Promise<unknown>
  onClear: () => void
  accept?: string
  helpText?: string
}

/** A single 64×64 frame upload slot (Seedance 1.5 first/last frame guides). */
export function FrameUploadSlot({
  label, url, isUploading, onUpload, onClear, accept = 'image/jpeg,image/png,image/webp', helpText,
}: FrameUploadSlotProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      await onUpload(file)
    } catch {
      // Upload callers surface a specific toast; avoid an unhandled event-handler rejection.
    } finally {
      e.target.value = ''
    }
  }

  return (
    <div className="space-y-1">
      <div className={cn(
        'relative h-16 w-16 rounded-lg border-2 border-dashed transition-all duration-300',
        url ? 'border-border' : 'border-border/50 hover:border-primary/50',
        isUploading && 'pointer-events-none opacity-60',
      )}>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        aria-label={`Upload ${label}`}
        onChange={handleFileChange}
      />
      {isUploading ? (
        <Spinner className="absolute inset-0 m-auto h-4 w-4" />
      ) : url ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={label} className="w-full h-full object-cover rounded-lg" />
          <PlainButton
            type="button"
            onClick={(e) => { e.stopPropagation(); onClear() }}
            className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-background border border-border flex items-center justify-center text-muted-foreground hover:text-destructive"
            aria-label={`Remove ${label}`}
          >
            <XIcon className="h-2.5 w-2.5" />
          </PlainButton>
        </>
      ) : (
        <PlainButton
          type="button"
          onClick={() => inputRef.current?.click()}
          className="absolute inset-0 flex w-full flex-col items-center justify-center gap-1 rounded-lg"
          aria-label={`Upload ${label}`}
        >
          <ImagePlus className="h-4 w-4 text-muted-foreground/50" />
          <span className="text-xs text-muted-foreground/50 leading-tight text-center">{label}</span>
        </PlainButton>
      )}
      </div>
      {helpText && <p className="max-w-40 type-micro text-muted-foreground/60">{helpText}</p>}
    </div>
  )
}
