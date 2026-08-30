'use client'

import { ImageIcon } from 'lucide-react'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { ImageCard } from './ImageCard'

interface Props {
  images: AiImageGeneration[]
  onImageClick: (index: number) => void
  onDelete: (id: string) => void
  onRetry: (image: AiImageGeneration) => void
  view?: 'grid' | 'list'
}

export function ImageGrid({ images, onImageClick, onDelete, onRetry, view = 'grid' }: Props) {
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
    // Results-first mobile uses two equal slots, matching the approved 390px studio.
    // Desktop gains a fourth column only when the flexible results canvas has room.
    <div className={view === 'grid' ? 'grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4' : 'grid grid-cols-1 gap-3'}>
      {images.map((image, index) => (
        <div
          key={image.id}
          data-testid="image-result"
          className="min-w-0"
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
