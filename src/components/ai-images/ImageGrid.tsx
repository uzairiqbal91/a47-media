'use client'

import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { ImageCard } from './ImageCard'
import { CreatorEmptyState } from '@/components/shared/CreatorEmptyState'

interface Props {
  images: AiImageGeneration[]
  onImageClick: (index: number) => void
  onDelete: (id: string) => void
  onRetry: (image: AiImageGeneration) => void
  onCreate: () => void
  view?: 'grid' | 'list'
  selectedImageId?: string
}

export function ImageGrid({ images, onImageClick, onDelete, onRetry, onCreate, view = 'grid', selectedImageId }: Props) {
  if (images.length === 0) {
    return <CreatorEmptyState kind="empty" title="Create your first image" description="Describe a scene to generate AI images with Seedream 5.0." onAction={onCreate} />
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
            selected={image.id === selectedImageId}
            onClick={() => onImageClick(index)}
            onDelete={() => onDelete(image.id)}
            onRetry={() => onRetry(image)}
          />
        </div>
      ))}
    </div>
  )
}
