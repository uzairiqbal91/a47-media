'use client'

import { ImageIcon } from 'lucide-react'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { ImageCard } from './ImageCard'
import type { GalleryViewMode } from '@/components/shared/GalleryViewToggle'

interface Props {
  images: AiImageGeneration[]
  onImageClick: (index: number) => void
  onDelete: (id: string) => void
  onRetry: (image: AiImageGeneration) => void
  viewMode?: GalleryViewMode
}

export function ImageGrid({ images, onImageClick, onDelete, onRetry, viewMode = 'detailed' }: Props) {
  if (images.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center mb-4">
          <ImageIcon className="h-8 w-8 text-muted-foreground" />
        </div>
        <h3 className="text-lg font-semibold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-1">
          Create your first image
        </h3>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] max-w-sm">
          Describe a scene below to generate AI images with Seedream 5.0
        </p>
      </div>
    )
  }

  return (
    <div className="columns-2 sm:columns-3 gap-3">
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
