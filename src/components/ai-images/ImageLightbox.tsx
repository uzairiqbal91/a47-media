'use client'

import { useEffect, useMemo, useState } from 'react'
import { Layers3 } from 'lucide-react'
import { LibraryImagePreview } from '@/components/media-library/LibraryImagePreview'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { normalizeImage } from '@/lib/media-library/normalize'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { LayerDecompositionPanel } from './LayerDecompositionPanel'

interface Props {
  images: AiImageGeneration[]
  currentIndex: number
  onClose: () => void
  onDelete: (id: string) => Promise<void>
  onCreateVariation: (image: AiImageGeneration) => void
  onRegenerate: (image: AiImageGeneration) => void
  onAnimate: (image: AiImageGeneration) => void
  onUpdate: (image: AiImageGeneration, update: { title?: string; isFavorite?: boolean }) => Promise<void>
}

export function ImageLightbox({
  images,
  currentIndex,
  onClose,
  onDelete,
  onCreateVariation,
  onRegenerate,
  onAnimate,
  onUpdate,
}: Props) {
  const [index, setIndex] = useState(currentIndex)
  const [showLayers, setShowLayers] = useState(false)
  const image = images[index]
  const items = useMemo(() => images.map((candidate) => normalizeImage(
    candidate as unknown as Record<string, unknown>,
    {
      display_name: candidate.display_name ?? null,
      is_favorite: candidate.is_favorite === true,
    },
  )), [images])
  const item = items[index]

  useEffect(() => {
    setIndex(currentIndex)
    setShowLayers(false)
  }, [currentIndex])

  if (!image?.image_url || !item) return null

  return (
    <LibraryImagePreview
      open
      item={item}
      items={items}
      onOpenChange={(open) => { if (!open) onClose() }}
      onOpenItem={(nextItem: MediaLibraryItem) => {
        const nextIndex = items.findIndex(candidate => candidate.id === nextItem.id)
        if (nextIndex >= 0) {
          setIndex(nextIndex)
          setShowLayers(false)
        }
      }}
      onUpdate={(_item, update) => onUpdate(image, update)}
      onDelete={() => onDelete(image.id)}
      onRegenerate={() => onRegenerate(image)}
      onCreate={(_item, mode) => {
        if (mode === 'video') onAnimate(image)
        else onCreateVariation(image)
      }}
      additionalSecondaryActions={image.status === 'completed' ? [{
        label: showLayers ? 'Hide layers' : 'Split into layers',
        icon: Layers3,
        onSelect: () => setShowLayers(value => !value),
      }] : []}
      detailsContent={image.status === 'completed' && showLayers ? (
        <LayerDecompositionPanel
          key={image.id}
          startEndpoint={`/api/ai-images/${image.id}/decompositions`}
        />
      ) : null}
    />
  )
}
