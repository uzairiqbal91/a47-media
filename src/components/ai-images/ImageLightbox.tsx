'use client'

import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, Download, ImagePlus, RotateCcw } from 'lucide-react'
import { downloadFile } from '@/components/ai-videos/utils'
import { ImagePreviewDialog } from '@/components/shared/ImagePreviewDialog'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import {
  IMAGE_SIZE_LABELS,
  NANO_BANANA_PRO_MODEL,
  parseReferenceImageUrls,
  SEEDREAM_MODEL,
  SEEDREAM_PRO_MODEL,
} from '@/lib/ai/ai-image-models'

interface Props {
  images: AiImageGeneration[]
  currentIndex: number
  onClose: () => void
  onDelete: (id: string) => Promise<void>
  onRetry: (image: AiImageGeneration) => void
  onUseAsReference: (image: AiImageGeneration) => void
}

function modelLabel(model: string | null | undefined) {
  if (model === 'gpt-image-2') return 'GPT Image 2'
  if (model === NANO_BANANA_PRO_MODEL) return 'Nano Banana Pro'
  if (model === SEEDREAM_PRO_MODEL) return 'Seedream 5.0 Pro'
  if (model === SEEDREAM_MODEL) return 'Seedream 5.0'
  return model || 'Image model'
}

export function ImageLightbox({
  images,
  currentIndex,
  onClose,
  onDelete,
  onRetry,
  onUseAsReference,
}: Props) {
  const [index, setIndex] = useState(currentIndex)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const image = images[index]
  const hasPrev = index > 0
  const hasNext = index < images.length - 1

  useEffect(() => setIndex(currentIndex), [currentIndex])
  useEffect(() => {
    setCopied(false)
    setError(null)
  }, [image?.id])
  useEffect(() => {
    if (!copied) return
    const timeout = window.setTimeout(() => setCopied(false), 2_000)
    return () => window.clearTimeout(timeout)
  }, [copied])

  const goPrev = useCallback(() => {
    if (hasPrev) setIndex(current => current - 1)
  }, [hasPrev])

  const goNext = useCallback(() => {
    if (hasNext) setIndex(current => current + 1)
  }, [hasNext])

  if (!image?.image_url) return null
  const imageUrl = image.image_url

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(imageUrl)
      setCopied(true)
      setError(null)
    } catch {
      setError('Could not copy the image URL.')
    }
  }

  return (
    <ImagePreviewDialog
      open
      identityKey={image.id}
      image={{
        src: imageUrl,
        alt: image.prompt,
        title: 'Image preview',
        prompt: image.prompt,
        createdAt: image.created_at,
        model: modelLabel(image.model),
        size: IMAGE_SIZE_LABELS[image.size] || image.size,
        quality: image.quality,
        references: parseReferenceImageUrls(image.reference_image_url),
      }}
      position={{ current: index + 1, total: images.length }}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      onPrevious={hasPrev ? goPrev : undefined}
      onNext={hasNext ? goNext : undefined}
      primaryAction={{
        label: 'Download',
        icon: Download,
        onSelect: () => downloadFile(imageUrl, `ai-image-${image.id.slice(0, 8)}.png`),
      }}
      secondaryActions={[
        { label: 'Use as reference', icon: ImagePlus, onSelect: () => onUseAsReference(image) },
        { label: 'Reuse settings', icon: RotateCcw, onSelect: () => onRetry(image) },
      ]}
      moreActions={[
        {
          label: copied ? 'Copied' : 'Copy URL',
          icon: copied ? Check : Copy,
          onSelect: () => void copyUrl(),
        },
      ]}
      error={error}
      onDelete={() => onDelete(image.id)}
    />
  )
}
