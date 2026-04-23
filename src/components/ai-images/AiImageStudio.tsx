'use client'

import { useState, useCallback, useRef, useMemo } from 'react'
import { toast } from 'sonner'
import type { AiImageGeneration, ImageSize, ImageModelId, GptImage2Quality, GptImage2Size } from '@/lib/ai/ai-image-models'
import { MAX_REFERENCE_IMAGES, parseReferenceImageUrls, AI_IMAGE_MODELS } from '@/lib/ai/ai-image-models'
import { ImageModelSelector } from './ImageModelSelector'
import { ImagePromptBar } from './ImagePromptBar'
import { ImageGrid } from './ImageGrid'
import { ImageLightbox } from './ImageLightbox'
import { GalleryViewToggle, getInitialViewMode, persistViewMode, type GalleryViewMode } from '@/components/shared/GalleryViewToggle'
import { FloatingProcessingIndicator } from '@/components/shared/FloatingProcessingIndicator'

interface Props {
  initialImages: AiImageGeneration[]
}

export function AiImageStudio({ initialImages }: Props) {
  const [images, setImages] = useState<AiImageGeneration[]>(initialImages)
  const [isGenerating, setIsGenerating] = useState(false)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const [referenceImages, setReferenceImages] = useState<{ url: string }[]>([])
  const [viewMode, setViewMode] = useState<GalleryViewMode>(getInitialViewMode)
  const [selectedModel, setSelectedModel] = useState<ImageModelId>('seedream')
  const [gptQuality, setGptQuality] = useState<GptImage2Quality>('medium')
  const [gptSize, setGptSize] = useState<GptImage2Size>('1024x1024')
  const promptBarRef = useRef<{ setPrompt: (p: string) => void } | null>(null)
  const galleryRef = useRef<HTMLDivElement>(null)

  const handleViewModeChange = useCallback((mode: GalleryViewMode) => {
    setViewMode(mode)
    persistViewMode(mode)
  }, [])

  const processingCount = useMemo(
    () => images.filter(img => img.status === 'processing').length,
    [images]
  )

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
    reference_image_urls?: string[]
  }) => {
    // Capture model state at submission time — prevents stale closure
    const modelOpts = {
      model: selectedModel,
      quality: gptQuality,
      gpt_size: gptSize,
    }

    setIsGenerating(true)

    const effectiveSize = modelOpts.model === 'gpt-image-2' ? modelOpts.gpt_size as ImageSize : opts.size

    // Optimistic: prepend shimmer placeholders
    const placeholders: AiImageGeneration[] = Array.from({ length: opts.count }, (_, i) => ({
      id: `placeholder-${Date.now()}-${i}`,
      publisher_id: '',
      prompt: opts.prompt,
      size: effectiveSize,
      status: 'processing' as const,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }))
    setImages(prev => [...placeholders, ...prev])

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
          reference_image_urls: opts.reference_image_urls?.length ? opts.reference_image_urls : undefined,
          ...modelOpts,
        }),
      })

      if (res.status === 429) {
        const data = await res.json()
        setImages(prev => prev.filter(img => !img.id.startsWith('placeholder-')))
        toast.error(data.error || 'Rate limit reached')
        return
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Generation failed' }))
        setImages(prev => prev.filter(img => !img.id.startsWith('placeholder-')))
        toast.error(data.error || 'Generation failed')
        return
      }

      // Refresh full list from server (replaces placeholders with real data)
      const refreshRes = await fetch('/api/ai-images')
      if (refreshRes.ok) {
        const refreshData = await refreshRes.json()
        setImages(refreshData.images)
      } else {
        // Fallback: just remove placeholders
        setImages(prev => prev.filter(img => !img.id.startsWith('placeholder-')))
      }
    } catch (err) {
      console.error('[AiImageStudio] Generation error:', err)
      setImages(prev => prev.filter(img => !img.id.startsWith('placeholder-')))
      toast.error('Failed to generate images. Please try again.')
    } finally {
      setIsGenerating(false)
    }
  }, [selectedModel, gptQuality, gptSize])

  const handleDelete = useCallback(async (id: string) => {
    const res = await fetch(`/api/ai-images/${id}`, { method: 'DELETE' })
    if (res.ok) {
      setImages(prev => prev.filter(img => img.id !== id))
      setLightboxIndex(null)
    }
  }, [])

  const handleRetry = useCallback((image: AiImageGeneration) => {
    promptBarRef.current?.setPrompt(image.prompt)
    // Restore reference images from the original generation
    const urls = parseReferenceImageUrls(image.reference_image_url)
    if (urls.length > 0) {
      setReferenceImages(urls.map(url => ({ url })))
    }
    setLightboxIndex(null)
  }, [])

  const handleUseAsReference = useCallback((image: AiImageGeneration) => {
    if (image.image_url) {
      setReferenceImages(prev =>
        prev.length >= MAX_REFERENCE_IMAGES ? prev : [...prev, { url: image.image_url! }]
      )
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
    <div className="flex h-[calc(100vh-80px)] bg-background text-foreground">
      {/* ── LEFT PANEL ── */}
      <div className="w-[340px] flex-shrink-0 border-r border-border flex flex-col bg-background">
        {/* Model selector dropdown */}
        <div className="px-6 pt-4 pb-0">
          <ImageModelSelector
            selectedModel={selectedModel}
            onSelect={(m) => !isGenerating && setSelectedModel(m)}
          />
        </div>

        <ImagePromptBar
          ref={promptBarRef}
          onGenerate={handleGenerate}
          isGenerating={isGenerating}
          model={selectedModel}
          gptQuality={gptQuality}
          gptSize={gptSize}
          onQualityChange={setGptQuality}
          onSizeChange={setGptSize}
          referenceImages={referenceImages}
          onAddReference={(url) => setReferenceImages(prev =>
            prev.length >= MAX_REFERENCE_IMAGES ? prev : [...prev, { url }]
          )}
          onRemoveReference={(index) => setReferenceImages(prev =>
            prev.filter((_, i) => i !== index)
          )}
          onClearAllReferences={() => setReferenceImages([])}
        />
      </div>

      {/* ── RIGHT GALLERY ── */}
      <div className="flex-1 flex flex-col min-w-0 relative">
        {/* Gallery header */}
        <div className="sticky top-0 z-10 px-6 py-3 border-b border-border bg-background/95 backdrop-blur-sm flex items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground font-display">
            My Images
          </h2>
          {images.length > 0 && (
            <span className="text-xs text-muted-foreground">
              ({images.length})
            </span>
          )}
          <div className="ml-auto">
            <GalleryViewToggle mode={viewMode} onChange={handleViewModeChange} />
          </div>
        </div>

        {/* Scrollable gallery */}
        <div ref={galleryRef} className="flex-1 overflow-y-auto px-6 py-4">
          <ImageGrid
            images={images}
            onImageClick={(index) => setLightboxIndex(index)}
            onDelete={handleDelete}
            onRetry={handleRetry}
            viewMode={viewMode}
          />
        </div>

        <FloatingProcessingIndicator
          processingCount={processingCount}
          galleryRef={galleryRef}
          processingSelector="[data-processing]"
        />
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
