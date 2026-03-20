'use client'

import { useState, useCallback, useRef, useMemo } from 'react'
import { toast } from 'sonner'
import type { AiImageGeneration, ImageSize } from '@/lib/ai/ai-image-models'
import { ImagePromptBar } from './ImagePromptBar'
import { ImageGrid } from './ImageGrid'
import { ImageLightbox } from './ImageLightbox'

interface Props {
  initialImages: AiImageGeneration[]
  initialRemaining: number
}

export function AiImageStudio({ initialImages, initialRemaining }: Props) {
  const [images, setImages] = useState<AiImageGeneration[]>(initialImages)
  const [remaining, setRemaining] = useState(initialRemaining)
  const [isGenerating, setIsGenerating] = useState(false)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const [referenceImage, setReferenceImage] = useState<{ url: string } | null>(null)
  const promptBarRef = useRef<{ setPrompt: (p: string) => void } | null>(null)

  // Memoize lightbox-eligible images (P2 #283: prevent -1 index)
  const lightboxImages = useMemo(
    () => images.filter(img => img.status === 'completed' || img.status === 'failed'),
    [images]
  )

  const handleGenerate = useCallback(async (opts: {
    prompt: string
    size: ImageSize
    count: number
    negative_prompt?: string
    watermark: boolean
    reference_image_url?: string
  }) => {
    setIsGenerating(true)

    // Optimistic: prepend shimmer placeholders
    const placeholders: AiImageGeneration[] = Array.from({ length: opts.count }, (_, i) => ({
      id: `placeholder-${Date.now()}-${i}`,
      publisher_id: '',
      prompt: opts.prompt,
      size: opts.size,
      status: 'processing' as const,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }))
    setImages(prev => [...placeholders, ...prev])
    setRemaining(prev => prev - opts.count)

    try {
      const res = await fetch('/api/ai-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: opts.prompt,
          size: opts.size,
          count: opts.count,
          negative_prompt: opts.negative_prompt || undefined,
          watermark: opts.watermark,
          reference_image_url: opts.reference_image_url || undefined,
        }),
      })

      if (res.status === 429) {
        const data = await res.json()
        setImages(prev => prev.filter(img => !img.id.startsWith('placeholder-')))
        setRemaining(prev => data.remaining ?? prev + opts.count)
        toast.error(data.error || 'Rate limit reached')
        return
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Generation failed' }))
        setImages(prev => prev.filter(img => !img.id.startsWith('placeholder-')))
        setRemaining(prev => prev + opts.count)
        toast.error(data.error || 'Generation failed')
        return
      }

      const data = await res.json()
      setRemaining(data.remaining)

      // Refresh full list from server (replaces placeholders with real data)
      const refreshRes = await fetch('/api/ai-images')
      if (refreshRes.ok) {
        const refreshData = await refreshRes.json()
        setImages(refreshData.images)
        setRemaining(refreshData.remaining)
      } else {
        // Fallback: just remove placeholders
        setImages(prev => prev.filter(img => !img.id.startsWith('placeholder-')))
      }
    } catch (err) {
      console.error('[AiImageStudio] Generation error:', err)
      setImages(prev => prev.filter(img => !img.id.startsWith('placeholder-')))
      setRemaining(prev => prev + opts.count)
      toast.error('Failed to generate images. Please try again.')
    } finally {
      setIsGenerating(false)
    }
  }, [])

  const handleDelete = useCallback(async (id: string) => {
    const res = await fetch(`/api/ai-images/${id}`, { method: 'DELETE' })
    if (res.ok) {
      setImages(prev => prev.filter(img => img.id !== id))
      // Don't increment remaining — soft-delete preserves the row for rate limit counting
      setLightboxIndex(null)
    }
  }, [])

  const handleRetry = useCallback((image: AiImageGeneration) => {
    promptBarRef.current?.setPrompt(image.prompt)
    setLightboxIndex(null)
  }, [])

  const handleUseAsReference = useCallback((image: AiImageGeneration) => {
    if (image.image_url) {
      setReferenceImage({ url: image.image_url })
      setLightboxIndex(null)
    }
  }, [])

  // Compute lightbox index safely (P2 #283)
  const resolvedLightboxIndex = useMemo(() => {
    if (lightboxIndex === null) return null
    const clickedImage = images[lightboxIndex]
    if (!clickedImage) return null
    const idx = lightboxImages.findIndex(img => img.id === clickedImage.id)
    return idx >= 0 ? idx : null
  }, [lightboxIndex, images, lightboxImages])

  return (
    <div className="flex flex-col h-[calc(100vh-80px)] -mx-4 lg:-mx-8 -my-8 bg-background text-foreground relative">
      {/* Gallery header */}
      <div className="px-4 lg:px-6 py-3 flex items-center gap-2 sticky top-0 bg-background/95 backdrop-blur-sm z-10 border-b border-border">
        <h2 className="text-sm font-semibold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
          My Images
        </h2>
        {images.length > 0 && (
          <span className="text-xs text-muted-foreground">
            ({images.length})
          </span>
        )}
      </div>

      {/* Scrollable image gallery */}
      <div className="flex-1 overflow-y-auto px-4 lg:px-6 py-4">
        <ImageGrid
          images={images}
          onImageClick={(index) => setLightboxIndex(index)}
          onDelete={handleDelete}
          onRetry={handleRetry}
        />
      </div>

      {/* Floating prompt bar at bottom */}
      <div className="sticky bottom-0 z-20 px-4 lg:px-6 pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto max-w-4xl bg-card/80 backdrop-blur-xl border border-border rounded-t-2xl shadow-lg p-4">
          <ImagePromptBar
            ref={promptBarRef}
            onGenerate={handleGenerate}
            isGenerating={isGenerating}
            remaining={remaining}
            referenceImage={referenceImage}
            onClearReference={() => setReferenceImage(null)}
            onSetReference={(url) => setReferenceImage({ url })}
          />
        </div>
      </div>

      {/* Lightbox */}
      {resolvedLightboxIndex !== null && (
        <ImageLightbox
          images={lightboxImages}
          currentIndex={resolvedLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onDelete={handleDelete}
          onRetry={handleRetry}
          onUseAsReference={handleUseAsReference}
        />
      )}
    </div>
  )
}
