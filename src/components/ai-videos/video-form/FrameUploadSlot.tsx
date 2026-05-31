'use client'

import { useRef } from 'react'
import { ImagePlus, X as XIcon } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

interface FrameUploadSlotProps {
  label: string
  url: string | null
  isUploading: boolean
  onUpload: (file: File) => Promise<void>
  onClear: () => void
}

/** A single 64×64 frame upload slot (Seedance 1.5 first/last frame guides). */
export function FrameUploadSlot({ label, url, isUploading, onUpload, onClear }: FrameUploadSlotProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    await onUpload(file)
    e.target.value = ''
  }

  return (
    <div
      className={cn(
        'relative w-16 h-16 rounded-lg border-2 border-dashed transition-all duration-300',
        url ? 'border-border cursor-default' : 'border-border/50 hover:border-primary/50 cursor-pointer',
        isUploading ? 'opacity-60 pointer-events-none' : ''
      )}
      onClick={() => !url && inputRef.current?.click()}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={handleFileChange}
      />
      {isUploading ? (
        <Spinner className="absolute inset-0 m-auto h-4 w-4" />
      ) : url ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={label} className="w-full h-full object-cover rounded-lg" />
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onClear() }}
            className="absolute -top-1.5 -right-1.5 h-4 w-4 rounded-full bg-background border border-border flex items-center justify-center text-muted-foreground hover:text-destructive"
            aria-label={`Remove ${label}`}
          >
            <XIcon className="h-2.5 w-2.5" />
          </button>
        </>
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
          <ImagePlus className="h-4 w-4 text-muted-foreground/50" />
          <span className="text-xs text-muted-foreground/50 leading-tight text-center">{label}</span>
        </div>
      )}
    </div>
  )
}
