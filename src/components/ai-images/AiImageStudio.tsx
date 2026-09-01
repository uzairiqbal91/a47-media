'use client'

import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import { toast } from 'sonner'
import type { AiImageGeneration, ImageSize, ImageModelId, GptImage2Quality, GptImage2Size } from '@/lib/ai/ai-image-models'
import { MAX_REFERENCE_IMAGES, parseReferenceImageUrls, NANO_BANANA_PRO_MODEL, SEEDREAM_PRO_MODEL } from '@/lib/ai/ai-image-models'
import { ImageModelSelector } from './ImageModelSelector'
import { ImagePromptBar } from './ImagePromptBar'
import type { ImagePromptBarHandle } from './ImagePromptBar'
import { ImageGrid } from './ImageGrid'
import { ImageResultsToolbar, type ImageResultSort, type ImageResultView } from './ImageResultsToolbar'
import { ImageLightbox } from './ImageLightbox'
import { ImagePreviewWorkspace } from './ImagePreviewWorkspace'
import { FloatingProcessingIndicator } from '@/components/shared/FloatingProcessingIndicator'
import { CreationSheet } from '@/components/dashboard/CreationSheet'
import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'
import { submitAccepted, submitRefused, type SubmitResult } from '@/lib/dashboard/submit-result'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'
import type { OnboardingDraft } from '@/lib/onboarding/creator-onboarding'

interface Props {
  initialImages: AiImageGeneration[]
  initialDraft?: Extract<OnboardingDraft, { mode: 'image' }>
}

export function AiImageStudio({ initialImages, initialDraft }: Props) {
  const isPhone = useIsPhoneViewport()
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [images, setImages] = useState<AiImageGeneration[]>(initialImages)
  const [isGenerating, setIsGenerating] = useState(false)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const [selectedImageId, setSelectedImageId] = useState<string | null>(() => {
    const newest = initialImages
      .filter(image => image.status === 'completed' && image.image_url)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0]
    return newest?.id ?? null
  })
  const [referenceImages, setReferenceImages] = useState<{ url: string }[]>([])
  const [creationPrompt, setCreationPrompt] = useState<string | undefined>(undefined)
  const [selectedModel, setSelectedModel] = useState<ImageModelId>('seedream')
  const [gptQuality, setGptQuality] = useState<GptImage2Quality>('medium')
  const [gptSize, setGptSize] = useState<GptImage2Size>('1:1')
  const [resultSort, setResultSort] = useState<ImageResultSort>('newest')
  const [resultView, setResultView] = useState<ImageResultView>('grid')
  const promptBarRef = useRef<ImagePromptBarHandle | null>(null)
  const galleryRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const draft = initialDraft ?? consumeCreationPrefill('image')
    if (!draft) return
    setCreationPrompt(draft.prompt)
    if (draft.referenceUrl) setReferenceImages([{ url: draft.referenceUrl }])
  }, [initialDraft])

  const processingCount = useMemo(
    () => images.filter(img => img.status === 'processing').length,
    [images]
  )

  const visibleImages = useMemo(() => (
    images.filter(image => image.status !== 'failed').sort((a, b) => {
      const direction = resultSort === 'newest' ? -1 : 1
      return direction * (new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
    })
  ), [images, resultSort])

  // Memoize lightbox-eligible images (P2 #283: prevent -1 index)
  const lightboxImages = useMemo(
    () => images.filter(img => img.status === 'completed'),
    [images]
  )

  const completedImages = useMemo(
    () => visibleImages.filter(image => image.status === 'completed' && image.image_url),
    [visibleImages]
  )

  const selectedImage = useMemo(
    () => completedImages.find(image => image.id === selectedImageId) ?? completedImages[0] ?? null,
    [completedImages, selectedImageId]
  )

  useEffect(() => {
    if (selectedImage?.id !== selectedImageId) setSelectedImageId(selectedImage?.id ?? null)
  }, [selectedImage, selectedImageId])

  // Returns the submit-result contract (KTD12) and does NOT toast: on a phone the reason
  // has to render inside the creation sheet, where the on-screen keyboard cannot cover it.
  // `generateAndToast` below restores the toast for the desktop panel, which has no sheet.
  const handleGenerate = useCallback(async (opts: {
    prompt: string
    size: ImageSize
    count: number
    negative_prompt?: string
    watermark: boolean
    reference_image_urls?: string[]
  }): Promise<SubmitResult> => {
    // Capture model state at submission time — prevents stale closure
    const modelOpts = {
      model: selectedModel,
      quality: gptQuality,
      gpt_size: gptSize,
    }

    setIsGenerating(true)

    const effectiveSize: ImageSize = modelOpts.model === 'gpt-image-2' || modelOpts.model === 'nano-banana-pro'
      ? modelOpts.gpt_size
      : opts.size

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
        return submitRefused(data.error || 'Rate limit reached')
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Generation failed' }))
        setImages(prev => prev.filter(img => !img.id.startsWith('placeholder-')))
        return submitRefused(data.error || 'Generation failed')
      }

      // Refresh full list from server (replaces placeholders with real data)
      const refreshRes = await fetch('/api/ai-images')
      if (refreshRes.ok) {
        const refreshData = await refreshRes.json()
        const refreshedImages = refreshData.images as AiImageGeneration[]
        setImages(refreshedImages)
        const newestCompleted = refreshedImages
          .filter(image => image.status === 'completed' && image.image_url)
          .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0]
        if (newestCompleted) setSelectedImageId(newestCompleted.id)
      } else {
        // Fallback: just remove placeholders
        setImages(prev => prev.filter(img => !img.id.startsWith('placeholder-')))
      }
      return submitAccepted()
    } catch (err) {
      console.error('[AiImageStudio] Generation error:', err)
      setImages(prev => prev.filter(img => !img.id.startsWith('placeholder-')))
      return submitRefused('Failed to generate images. Please try again.')
    } finally {
      setIsGenerating(false)
    }
  }, [selectedModel, gptQuality, gptSize])

  /** The desktop path: no sheet to render a refusal into, so the toast stays. */
  const generateAndToast = useCallback(
    async (opts: Parameters<typeof handleGenerate>[0]): Promise<SubmitResult> => {
      const result = await handleGenerate(opts)
      if (!result.accepted) toast.error(result.reason, { description: result.detail })
      return result
    },
    [handleGenerate]
  )

  const handleDelete = useCallback(async (id: string) => {
    const res = await fetch(`/api/ai-images/${id}`, { method: 'DELETE' })
    if (res.ok) {
      setImages(prev => prev.filter(img => img.id !== id))
      setLightboxIndex(null)
      setSelectedImageId(current => current === id ? null : current)
    }
  }, [])

  const handleRetry = useCallback((image: AiImageGeneration) => {
    const urls = parseReferenceImageUrls(image.reference_image_url)
    setReferenceImages(urls.map(url => ({ url })))
    setSelectedModel(
      image.model === 'gpt-image-2'
        ? 'gpt-image-2'
        : image.model === NANO_BANANA_PRO_MODEL
          ? 'nano-banana-pro'
          : image.model === SEEDREAM_PRO_MODEL
            ? 'seedream-pro'
            : 'seedream'
    )
    if (image.quality) setGptQuality(image.quality)
    if (image.size === '1:1' || image.size === '9:16' || image.size === '16:9') setGptSize(image.size)
    setLightboxIndex(null)

    if (isPhone) {
      // The prompt bar only exists while the creation sheet is open on a phone, so the
      // sheet has to open first — setting the prompt on an unmounted ref is a silent
      // no-op, and the user gets an empty form where they asked for a retry.
      setIsCreateOpen(true)
      setTimeout(() => {
        promptBarRef.current?.setPrompt(image.prompt)
        promptBarRef.current?.setNegativePrompt(image.negative_prompt ?? '')
      }, 50)
      return
    }

    promptBarRef.current?.setPrompt(image.prompt)
    promptBarRef.current?.setNegativePrompt(image.negative_prompt ?? '')
  }, [isPhone])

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

  // One definition of each control, consumed by both branches — a second copy of this
  // prop list is how the phone sheet and the desktop panel drift apart.
  const modelSelector = (
    <ImageModelSelector
      selectedModel={selectedModel}
      onSelect={(m) => !isGenerating && setSelectedModel(m)}
    />
  )

  const promptBar = (onGenerate: typeof handleGenerate) => (
    <ImagePromptBar
      ref={promptBarRef}
      initialPrompt={creationPrompt}
      onGenerate={onGenerate}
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
  )

  const resultsGrid = (
    <ImageGrid
      images={visibleImages}
      selectedImageId={isPhone ? undefined : selectedImage?.id}
      onImageClick={(index) => {
        const clicked = visibleImages[index]
        if (!clicked || clicked.status !== 'completed') return
        if (isPhone) {
          setLightboxIndex(images.findIndex(image => image.id === clicked.id))
          return
        }
        setSelectedImageId(clicked.id)
      }}
      onDelete={handleDelete}
      onRetry={handleRetry}
      onCreate={() => { setIsCreateOpen(true); setTimeout(() => promptBarRef.current?.setPrompt(''), 0) }}
      view={resultView}
    />
  )

  const resultsToolbar = (compact = false) => (
    <ImageResultsToolbar
      resultCount={visibleImages.length}
      sort={resultSort}
      view={resultView}
      onSortChange={setResultSort}
      onViewChange={setResultView}
      compact={compact}
    />
  )

  const lightbox = resolvedLightboxIndex !== null && (
    <ImageLightbox
      images={lightboxImages}
      currentIndex={resolvedLightboxIndex}
      onClose={() => setLightboxIndex(null)}
      onDelete={handleDelete}
      onRetry={handleRetry}
      onUseAsReference={handleUseAsReference}
    />
  )

  // ── PHONE: results first, creation in a sheet over them (R7, R8, KD1) ──
  // Same conversion as AI Videos. A branch, not a `lg:` class, so the 340px control
  // panel does not MOUNT here — two prompt bars would mean two prompt states and two
  // reference-image lists (KTD11).
  if (isPhone) {
    return (
      <div className="flex flex-col mobile-shell-min-height bg-background text-foreground">
        <div className="sticky top-0 z-10">{resultsToolbar(true)}</div>

        <div className="flex-1 py-4">{resultsGrid}</div>

        <CreationSheet
          open={isCreateOpen}
          onOpenChange={setIsCreateOpen}
          title="New image"
          description="Describe the image you want."
          triggerLabel="Create images"
        >
          {(submit) => (
            <div className="space-y-4">
              {modelSelector}
              {promptBar((opts) => submit(() => handleGenerate(opts)))}
            </div>
          )}
        </CreationSheet>

        {lightbox}
      </div>
    )
  }

  // ── DESKTOP: creation controls + persistent light preview workspace ──
  // `hidden lg:flex` — see AiVideoStudio: the hook reports desktop for the first render,
  // and a phone must not paint the split-pane while waiting for it.
  return (
    <div className="hidden min-h-0 flex-1 overflow-hidden bg-background px-3 py-3 text-foreground lg:block xl:px-5 xl:py-5">
      <div className="mx-auto flex h-full min-h-0 w-full max-w-[96rem] overflow-hidden rounded-2xl border border-border bg-card shadow-[0_8px_30px_rgba(20,20,20,0.05)]">
        {/* ── LEFT PANEL ── */}
        <div className="flex w-[320px] flex-shrink-0 flex-col border-r border-border bg-card xl:w-[360px]">
          <div className="border-b border-border px-6 pb-3 pt-5">
            <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">Create</p>
            <h2 className="mt-1 text-lg font-semibold text-foreground">Create image</h2>
          </div>
          {/* Model selector dropdown */}
          <div className="px-6 pb-0 pt-4">{modelSelector}</div>

          {promptBar(generateAndToast)}
        </div>

        {/* ── RIGHT PREVIEW + CREATIONS ── */}
        <div className="relative flex min-w-0 flex-1 flex-col bg-background">
          <ImagePreviewWorkspace
            key={selectedImage?.id ?? 'empty-preview'}
            image={selectedImage}
            images={completedImages}
            onSelect={setSelectedImageId}
            onDelete={handleDelete}
            onReuse={handleRetry}
            onUseAsReference={handleUseAsReference}
          />

          <div className="flex h-[15rem] shrink-0 flex-col border-t border-border bg-card">
            {resultsToolbar()}
            <div ref={galleryRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3 xl:px-6">
              {resultsGrid}
            </div>
          </div>

          <FloatingProcessingIndicator
            processingCount={processingCount}
            galleryRef={galleryRef}
            processingSelector="[data-processing]"
          />
        </div>
      </div>
    </div>
  )
}
