'use client'

import { useState } from 'react'
import { Download, Trash2, RotateCcw, AlertCircle, Loader2 } from 'lucide-react'
import { SEEDREAM_PRO_MODEL } from '@/lib/ai/ai-image-models'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { downloadFile } from '@/components/ai-videos/utils'

interface Props {
  image: AiImageGeneration
  onClick: () => void
  onDelete?: () => void
  onRetry?: () => void
  presentation?: 'library'
}

export function ImageCard({ image, onClick, onDelete, onRetry, presentation }: Props) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const isLibraryPresentation = presentation === 'library'
  const frameClass = isLibraryPresentation ? 'aspect-[4/3]' : ''
  const frameTestId = isLibraryPresentation ? 'library-image-frame' : undefined

  if (image.status === 'processing' || image.status === 'pending') {
    return (
      <div data-testid={frameTestId} className={`relative overflow-hidden rounded-[4px] bg-muted animate-pulse ${frameClass || 'aspect-square'}`}>
        <div className="absolute inset-0 flex items-center justify-center">
          <Loader2 className="h-6 w-6 text-muted-foreground animate-spin" />
        </div>
      </div>
    )
  }

  if (image.status === 'failed') {
    return (
      <div
        data-testid={frameTestId}
        className={`relative cursor-pointer overflow-hidden rounded-[4px] border border-destructive/20 bg-destructive/5 group ${frameClass || 'aspect-square'}`}
        onClick={onClick}
      >
        <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center gap-2">
          <AlertCircle className="h-6 w-6 text-destructive" />
          <p className="text-xs text-destructive line-clamp-2">
            {image.error_message || 'Generation failed'}
          </p>
          {onRetry && (
            <button
              onClick={(e) => { e.stopPropagation(); onRetry() }}
              className="flex items-center gap-1 text-xs text-primary hover:underline mt-1"
            >
              <RotateCcw className="h-3 w-3" />
              Retry
            </button>
          )}
        </div>
      </div>
    )
  }

  if (!image.image_url) return null

  return (
    <div data-testid={frameTestId} className={`relative overflow-hidden rounded-[4px] bg-muted group ${frameClass}`}>
      <button
        type="button"
        aria-label={`Open image: ${image.prompt}`}
        onClick={onClick}
        className={`block w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${isLibraryPresentation ? 'h-full' : ''}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={image.image_url}
          alt={image.prompt.slice(0, 80)}
          loading="lazy"
          className={`block w-full transition-transform duration-200 group-hover:scale-105 ${isLibraryPresentation ? 'h-full object-cover' : 'h-auto'}`}
        />

        <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded text-[10px] font-medium bg-black/60 text-white z-10">
          {image.model === 'gpt-image-2'
            ? `GPT · ${image.quality ?? 'medium'}`
            : image.model === SEEDREAM_PRO_MODEL
              ? 'Seedream 5.0 Pro'
              : 'Seedream'}
        </span>
      </button>

      <div className="pointer-events-none absolute inset-0 bg-black/0 group-hover:bg-black/40 group-focus-within:bg-black/40 transition-colors duration-200 flex items-end">
        <div className="pointer-events-auto w-full p-2 flex gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200">
          <button
            type="button"
            aria-label="Download image"
            onClick={(e) => {
              e.stopPropagation()
              downloadFile(image.image_url!, `ai-image-${image.id.slice(0, 8)}.png`)
            }}
            className="p-1.5 rounded bg-white/20 hover:bg-white/40 text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            title="Download"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          {onRetry && (
            <button
              onClick={(e) => {
                e.stopPropagation()
                onRetry()
              }}
              className="p-1.5 rounded bg-white/20 hover:bg-white/40 text-white transition-colors"
              title="Retry with same prompt"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          {onDelete && (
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
              className={`p-1.5 rounded transition-colors text-white ${
                confirmDelete ? 'bg-destructive/80 hover:bg-destructive' : 'bg-white/20 hover:bg-white/40'
              }`}
              title={confirmDelete ? 'Click again to confirm' : 'Delete'}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
