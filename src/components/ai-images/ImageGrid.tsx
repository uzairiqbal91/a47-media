'use client'

import { ImageIcon } from 'lucide-react'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { ImageCard } from './ImageCard'

interface Props {
  images: AiImageGeneration[]
  onImageClick: (index: number) => void
  onDelete: (id: string) => void
  onRetry: (image: AiImageGeneration) => void
}

export function ImageGrid({ images, onImageClick, onDelete, onRetry }: Props) {
  if (images.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center mb-4">
          <ImageIcon className="h-8 w-8 text-muted-foreground" />
        </div>
        <h3 className="text-lg font-semibold text-foreground font-display mb-1">
          Create your first image
        </h3>
        {/* Copy that names no form position: on a phone the prompt bar is a sheet behind
            the Create button, not the panel "below" this conversion removes. */}
        <p className="text-sm text-muted-foreground font-sans max-w-sm">
          Describe a scene to generate AI images with Seedream 5.0
        </p>
      </div>
    )
  }

  return (
    // R12 — one column at 320px. Two columns there gave ~140px thumbnails with the
    // action row on top of them; the desktop count (3 from `sm` up) is unchanged.
    <div className="columns-1 min-[420px]:columns-2 sm:columns-3 gap-3">
      {images.map((image, index) => (
        <div
          key={image.id}
          className="break-inside-avoid mb-3"
          {...(image.status === 'processing' ? { 'data-processing': '' } : {})}
        >
          <ImageCard
            image={image}
            onClick={() => onImageClick(index)}
            onDelete={() => onDelete(image.id)}
            onRetry={() => onRetry(image)}
          />
        </div>
      ))}
    </div>
  )
}
