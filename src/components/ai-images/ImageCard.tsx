'use client'

import { useState } from 'react'
import { Download, Trash2, RotateCcw, AlertCircle, Loader2 } from 'lucide-react'
import { SEEDREAM_PRO_MODEL } from '@/lib/ai/ai-image-models'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { downloadFile } from '@/components/ai-videos/utils'

interface Props {
  image: AiImageGeneration
  onClick: () => void
  onDelete: () => void
  onRetry: () => void
}

/** 44px on touch (DESIGN.md §12), the original cursor-sized padding from `lg` up. */
const ACTION_BUTTON_BASE =
  'flex min-h-[44px] min-w-[44px] items-center justify-center rounded p-1.5 text-white transition-colors lg:min-h-0 lg:min-w-0'
const ACTION_BUTTON_CLASS = `${ACTION_BUTTON_BASE} bg-white/20 hover:bg-white/40`

export function ImageCard({ image, onClick, onDelete, onRetry }: Props) {
  const [confirmDelete, setConfirmDelete] = useState(false)

  // Processing state — shimmer placeholder
  if (image.status === 'processing' || image.status === 'pending') {
    return (
      <div className="relative rounded-[4px] overflow-hidden bg-muted animate-pulse aspect-square">
        <div className="absolute inset-0 flex items-center justify-center">
          <Loader2 className="h-6 w-6 text-muted-foreground animate-spin" />
        </div>
      </div>
    )
  }

  // Failed state
  if (image.status === 'failed') {
    return (
      <div
        className="relative rounded-[4px] overflow-hidden bg-destructive/5 border border-destructive/20 aspect-square cursor-pointer group"
        onClick={onClick}
      >
        <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center gap-2">
          <AlertCircle className="h-6 w-6 text-destructive" />
          <p className="text-xs text-destructive line-clamp-2">
            {image.error_message || 'Generation failed'}
          </p>
          <button
            onClick={(e) => { e.stopPropagation(); onRetry() }}
            className="flex items-center gap-1 text-xs text-primary hover:underline mt-1"
          >
            <RotateCcw className="h-3 w-3" />
            Retry
          </button>
        </div>
      </div>
    )
  }

  // Completed state
  if (!image.image_url) return null

  return (
    <div
      className="relative rounded-[4px] overflow-hidden bg-muted cursor-pointer group"
      onClick={onClick}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={image.image_url}
        alt={image.prompt.slice(0, 80)}
        loading="lazy"
        className="w-full h-auto block transition-transform duration-200 group-hover:scale-105"
      />

      {/* Model badge */}
      <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded text-[10px] font-medium bg-black/60 text-white z-10">
        {image.model === 'gpt-image-2'
          ? `GPT · ${image.quality ?? 'medium'}`
          : image.model === SEEDREAM_PRO_MODEL
            ? 'Seedream 5.0 Pro'
            : 'Seedream'}
      </span>

      {/* Quick actions. R3 — a phone has no hover, so below `lg` the row is always
          on, over its own gradient scrim so white icons stay legible on a bright
          image; above `lg` the reveal-on-hover is exactly what it was. R4 — the
          buttons grow to a 44px hit area on touch and keep the cursor-sized
          padding on desktop. */}
      <div className="absolute inset-0 bg-black/0 lg:group-hover:bg-black/40 transition-colors duration-200 flex items-end">
        <div className="w-full p-2 flex gap-1 bg-gradient-to-t from-black/70 to-transparent lg:bg-none lg:opacity-0 lg:group-hover:opacity-100 transition-opacity duration-200">
          <button
            onClick={(e) => {
              e.stopPropagation()
              downloadFile(image.image_url!, `ai-image-${image.id.slice(0, 8)}.png`)
            }}
            className={ACTION_BUTTON_CLASS}
            aria-label="Download image"
            title="Download"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              onRetry()
            }}
            className={ACTION_BUTTON_CLASS}
            aria-label="Retry with same prompt"
            title="Retry with same prompt"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation()
              if (confirmDelete) {
                onDelete()
              } else {
                setConfirmDelete(true)
                setTimeout(() => setConfirmDelete(false), 3000)
              }
            }}
            className={`${ACTION_BUTTON_BASE} ${
              confirmDelete ? 'bg-destructive/80 hover:bg-destructive' : 'bg-white/20 hover:bg-white/40'
            }`}
            aria-label={confirmDelete ? 'Delete image — tap again to confirm' : 'Delete image'}
            title={confirmDelete ? 'Click again to confirm' : 'Delete'}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}
