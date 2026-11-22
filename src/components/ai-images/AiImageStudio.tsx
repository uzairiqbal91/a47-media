'use client'

import { useState, useCallback, useEffect, useRef, useMemo, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import { toast } from 'sonner'
import { savedRecreationUrl, type ImageRecreation } from '@/lib/dashboard/saved-recreation'
import {
  MAX_REFERENCE_IMAGES,
  parseReferenceImageUrls,
  persistImageModel,
  imageModelIdFromStored,
  resolveImageModelChoice,
  isGptImageModelId,
  VALID_GPT_QUALITIES,
  type AiImageGeneration,
  type ImageSize,
  type ImageModelId,
  type ImageModelSelection,
  type GptImage2Quality,
  type GptImage2Size,
} from '@/lib/ai/ai-image-models'
import type { AutoImagePlan } from '@/lib/ai/ai-image-auto-plan'
import { ImageModelSelector } from './ImageModelSelector'
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/ai/graphic-ladder-limits'
import { ImagePromptBar } from './ImagePromptBar'
import type { ImagePromptBarHandle } from './ImagePromptBar'
import { AutoImagePlanPreview } from './AutoImagePlanPreview'
import type { CreationResultSort, CreationResultView } from '@/components/creation/CreationResultsToolbar'
import { NewDirectionImageStage } from './NewDirectionImageStage'
import { StudioShell } from '@/components/shell/studio-shell'
import { submitAccepted, submitRefused, type SubmitResult } from '@/lib/dashboard/submit-result'
import { OUT_OF_USAGE_CODE } from '@/lib/billing/upgrade'
import { useMoreUsageLink } from '@/components/usage/use-more-usage-link'
import { isAlreadyStarting, newSubmitKey, postGenerationSubmit } from '@/lib/media/submit-generation'
import { animateImageToVideoPrefill, consumeCreationPrefill, importCreationReference, importInspirationReference, saveCreationPrefill } from '@/lib/dashboard/creation-prefill'
import type { OnboardingDraft } from '@/lib/onboarding/creator-onboarding'
import { categorizeImageError } from '@/lib/ai/image-error-categories'
import { GallerySkeleton, StreamedGallery, mergeGalleryRows } from '@/components/creation/streamed-gallery'

const ImageLightbox = dynamic(() => import('./ImageLightbox').then(module => module.ImageLightbox))

interface Props {
  initialImages?: AiImageGeneration[]
  /** Unawaited gallery load. The history grid is the only caller of `use()`. */
  galleryPromise?: Promise<AiImageGeneration[]>
  initialDraft?: Extract<OnboardingDraft, { mode: 'image' }>
  initialRecreation?: ImageRecreation
  maxConcurrent?: number
}

interface ImageGenerationResult {
  id: string
  status: 'completed' | 'failed' | 'processing'
  image_url?: string
  error_message?: string
}

function manualModelFor(image: AiImageGeneration): ImageModelId {
  const stored = imageModelIdFromStored(image.model)
  return stored ? resolveImageModelChoice(stored) : 'seedream'
}

function failedGenerationResult(images: ImageGenerationResult[]): SubmitResult | null {
  const failed = images.filter(image => image.status === 'failed')
  if (failed.length === 0) return null

  const errors = failed.map(image => categorizeImageError(image.error_message))
  const firstError = errors[0]
  if (errors.every(error => error.label === 'Prompt blocked by safety checks')) {
    return submitRefused(
      failed.length === images.length
        ? 'This prompt was blocked by the image model’s safety checks.'
        : `${failed.length} ${failed.length === 1 ? 'image was' : 'images were'} blocked by the image model’s safety checks.`,
      firstError.suggestion,
    )
  }

  return submitRefused(
    failed.length === images.length
      ? `${firstError.label}.`
      : `${failed.length} of ${images.length} images could not be generated.`,
    failed.length === images.length
      ? firstError.suggestion
      : 'The successful images are available in your library.',
  )
}

function countActiveImages(images: AiImageGeneration[]) {
  return images.filter(image => image.status === 'pending' || image.status === 'processing').length
}

function hasLocalImagePlaceholders(images: AiImageGeneration[]) {
  return images.some(image => image.id.startsWith('placeholder-'))
}

/** Same window as the Image Studio page: `source is null`, so Power Studio jobs cannot take a slot. */
const IMAGE_STUDIO_HISTORY_URL = '/api/v1/ai-images?scope=studio'

function isImageStudioHistoryRow(image: AiImageGeneration) {
  return image.source == null
}

export function AiImageStudio({ initialImages = [], galleryPromise, initialDraft, initialRecreation, maxConcurrent = 4 }: Props) {
  const router = useRouter()
  const moreUsage = useMoreUsageLink()
  const [images, setImages] = useState<AiImageGeneration[]>(initialImages)
  const [galleryReady, setGalleryReady] = useState(!galleryPromise)
  const imagesRef = useRef(initialImages)
  imagesRef.current = images
  const hydrateImages = useCallback((rows: AiImageGeneration[]) => {
    const merged = mergeGalleryRows(imagesRef.current, rows)
    imagesRef.current = merged
    setImages(merged)
    setGalleryReady(true)
  }, [])
  const lightboxOpenRef = useRef(false)
  const pendingHistoryRefreshRef = useRef(false)
  const refreshAfterPreviewRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!galleryReady) return
    let cancelled = false
    let inFlight = false
    const refreshHistory = async () => {
      if (cancelled || document.visibilityState !== 'visible') return
      if (lightboxOpenRef.current || hasLocalImagePlaceholders(imagesRef.current)) {
        pendingHistoryRefreshRef.current = true
        return
      }
      if (inFlight) return
      pendingHistoryRefreshRef.current = false
      inFlight = true
      const beforeRefresh = new Map(imagesRef.current.map(image => [image.id, image]))
      try {
        const response = await fetch(IMAGE_STUDIO_HISTORY_URL)
        if (!response.ok) return
        const body = await response.json() as { images?: AiImageGeneration[] }
        if (cancelled) return
        if (lightboxOpenRef.current || hasLocalImagePlaceholders(imagesRef.current)) {
          pendingHistoryRefreshRef.current = true
          return
        }
        if (!Array.isArray(body.images)) return
        pendingHistoryRefreshRef.current = false
        const incoming = body.images.filter(isImageStudioHistoryRow)
        setImages(current => {
          const currentIds = new Set(current.map(image => image.id))
          // Keep local generations/edits made during the request and do not resurrect local deletions.
          const localChanges = current.filter(image => image.id.startsWith('placeholder-') || beforeRefresh.get(image.id) !== image)
          const merged = mergeGalleryRows(localChanges, incoming.filter(image => !beforeRefresh.has(image.id) || currentIds.has(image.id)))
          imagesRef.current = merged
          return merged
        })
      } catch {
        // Keep the loaded history while offline; returning to the tab will try again.
      } finally {
        inFlight = false
        if (!cancelled && pendingHistoryRefreshRef.current && !lightboxOpenRef.current && !hasLocalImagePlaceholders(imagesRef.current)) void refreshHistory()
      }
    }
    const onVisible = () => { void refreshHistory() }
    refreshAfterPreviewRef.current = onVisible
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      refreshAfterPreviewRef.current = null
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [galleryReady])

  const [isImportingReference, setIsImportingReference] = useState(false)
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  lightboxOpenRef.current = lightboxIndex !== null
  const localGenerationPending = hasLocalImagePlaceholders(images)
  useEffect(() => {
    if (galleryReady && lightboxIndex === null && !localGenerationPending && pendingHistoryRefreshRef.current) refreshAfterPreviewRef.current?.()
  }, [galleryReady, lightboxIndex, localGenerationPending])
  const [referenceImages, setReferenceImages] = useState<{ url: string }[]>([])
  const [creationPrompt, setCreationPrompt] = useState<string | undefined>(undefined)
  // ENG-1315: the studio opens on a real model. Auto stays available to the dashboard home box and MCP.
  const [modelSelection, setModelSelection] = useState<ImageModelSelection>(initialRecreation?.model ?? DEFAULT_GPT_IMAGE_MODEL)
  const [manualModel, setManualModel] = useState<ImageModelId>(initialRecreation?.model ?? DEFAULT_GPT_IMAGE_MODEL)
  const [autoPlan, setAutoPlan] = useState<AutoImagePlan | null>(null)
  const [isConfiguring, setIsConfiguring] = useState(false)
  const [gptQuality, setGptQuality] = useState<GptImage2Quality>('medium')
  const [gptSize, setGptSize] = useState<GptImage2Size>('1:1')
  const [resultSort, setResultSort] = useState<CreationResultSort>('newest')
  const [resultView, setResultView] = useState<CreationResultView>('grid')
  const promptBarRef = useRef<ImagePromptBarHandle | null>(null)
  const submissionInFlightRef = useRef(false)
  const autoInputRevisionRef = useRef(0)
  const activeImageCountRef = useRef(countActiveImages(initialImages))

  useEffect(() => {
    if (initialRecreation) return
    const draft = initialDraft ?? consumeCreationPrefill('image')
    if (!draft) return
    setCreationPrompt(draft.prompt)
    if (!draft.referenceUrl && !draft.sourceImageId) return

    let cancelled = false
    setIsImportingReference(true)
    const importReference = draft.sourceImageId
      ? importCreationReference(draft.sourceImageId, '/api/v1/ai-images/upload-reference')
      : importInspirationReference(draft.referenceUrl!, '/api/v1/ai-images/upload-reference')
    void importReference
      .then((url) => {
        if (!cancelled) setReferenceImages([{ url }])
      })
      .catch(() => {
        if (!cancelled) toast.error(draft.sourceImageId
          ? 'Could not attach the selected image. Please try again.'
          : 'Could not import the inspiration reference. Please try again.')
      })
      .finally(() => {
        if (!cancelled) setIsImportingReference(false)
      })

    return () => { cancelled = true }
  }, [initialDraft, initialRecreation])

  const activeImageCount = useMemo(
    () => countActiveImages(images),
    [images]
  )
  const availableSlots = Math.max(0, maxConcurrent - activeImageCount)
  activeImageCountRef.current = activeImageCount

  // Memoize lightbox-eligible images (P2 #283: prevent -1 index)
  const lightboxImages = useMemo(
    () => images.filter(img => img.status !== 'failed'),
    [images],
  )

  const invalidateAutoPlan = useCallback(() => {
    autoInputRevisionRef.current += 1
    setAutoPlan(null)
  }, [])

  const handleConfigure = useCallback(async (opts: {
    prompt: string
    size: ImageSize
    count: number
    negative_prompt?: string
    watermark: boolean
    reference_image_urls?: string[]
  }): Promise<SubmitResult> => {
    if (submissionInFlightRef.current) {
      return submitRefused('Image configuration is already in progress.')
    }

    submissionInFlightRef.current = true
    setIsConfiguring(true)
    const inputRevision = autoInputRevisionRef.current

    try {
      const response = await fetch('/api/v1/ai-images/configure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: opts.prompt.trim(),
          referenceImages: opts.reference_image_urls ?? [],
          imageCount: opts.count,
        }),
      })
      const body = await response.json().catch(() => ({ error: 'Configuration failed' })) as {
        error?: string
        plan?: AutoImagePlan
      }
      if (!response.ok || !body.plan) {
        return submitRefused(body.error || 'Could not configure this image. Please try again.')
      }
      if (inputRevision !== autoInputRevisionRef.current) {
        return submitRefused('Image details changed. Configure again.')
      }

      setAutoPlan(body.plan)
      return submitAccepted()
    } catch {
      return submitRefused('Failed to configure the image. Please try again.')
    } finally {
      submissionInFlightRef.current = false
      setIsConfiguring(false)
    }
  }, [])

  // Returns the submit-result contract (KTD12) and does NOT toast: `submitAndToast` below does.
  const handleGenerate = useCallback(async (opts: {
    prompt: string
    size: ImageSize
    count: number
    negative_prompt?: string
    watermark: boolean
    reference_image_urls?: string[]
  }): Promise<SubmitResult> => {
    const submittedAutoPlan = modelSelection === 'auto' ? autoPlan : null
    if (modelSelection === 'auto' && !submittedAutoPlan) {
      return submitRefused('Configure the image before generating.')
    }

    const modelOpts = submittedAutoPlan
      ? {
          model: submittedAutoPlan.model,
          quality: submittedAutoPlan.quality,
          gpt_size: submittedAutoPlan.aspectRatio,
        }
      : {
          model: manualModel,
          quality: gptQuality,
          gpt_size: gptSize,
        }

    const effectiveSize: ImageSize = submittedAutoPlan
      ? submittedAutoPlan.size as ImageSize
      : isGptImageModelId(modelOpts.model) || modelOpts.model === 'nano-banana-pro' || modelOpts.model === 'nano-banana-flash'
        ? modelOpts.gpt_size as ImageSize
      : opts.size

    if (opts.count > Math.max(0, maxConcurrent - activeImageCountRef.current)) {
      return submitRefused('All image slots are in use — wait for one to finish.')
    }

    // Optimistic: prepend shimmer placeholders
    const placeholders: AiImageGeneration[] = Array.from({ length: opts.count }, () => ({
      id: `placeholder-${crypto.randomUUID()}`,
      publisher_id: '',
      prompt: opts.prompt,
      negative_prompt: opts.negative_prompt ?? null,
      size: effectiveSize,
      model: persistImageModel(modelOpts.model),
      quality: isGptImageModelId(modelOpts.model) && VALID_GPT_QUALITIES.includes(modelOpts.quality as GptImage2Quality)
        ? modelOpts.quality as GptImage2Quality
        : null,
      reference_image_url: opts.reference_image_urls?.length ? JSON.stringify(opts.reference_image_urls) : null,
      status: 'processing' as const,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }))
    const placeholderIds = new Set(placeholders.map(({ id }) => id))
    const removePlaceholders = () => setImages(prev => prev.filter(img => !placeholderIds.has(img.id)))
    activeImageCountRef.current += opts.count
    setImages(prev => [...placeholders, ...prev])

    try {
      const res = await postGenerationSubmit('/api/v1/ai-images', {
        prompt: opts.prompt,
        size: submittedAutoPlan?.size ?? opts.size,
        count: opts.count,
        negative_prompt: opts.negative_prompt || undefined,
        watermark: opts.watermark,
        reference_image_urls: opts.reference_image_urls?.length ? opts.reference_image_urls : undefined,
        ...modelOpts,
        ...(submittedAutoPlan ? { autoPlan: submittedAutoPlan } : {}),
      }, newSubmitKey())

      // A 409 "already starting" outlived the retries: shown below as it is, not as a stale plan.
      if (res.status === 409 && !(await isAlreadyStarting(res))) {
        const data = await res.json().catch(() => ({ error: 'Image configuration is stale. Configure again.' }))
        removePlaceholders()
        setAutoPlan(null)
        return submitRefused(data.error || 'Image configuration is stale. Configure again.')
      }

      if (res.status === 429) {
        const data = await res.json()
        removePlaceholders()
        return submitRefused(data.error || 'Rate limit reached')
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Generation failed' }))
        removePlaceholders()
        return submitRefused(data.error || 'Generation failed', undefined, res.status === 402 ? OUT_OF_USAGE_CODE : undefined)
      }

      const generationData = await res.json() as { images?: ImageGenerationResult[] }
      const generationResults = generationData.images ?? []
      const generationFailure = failedGenerationResult(generationResults)
      // A replayed submit can answer while its first try is still making the pictures.
      if (generationResults.length === placeholders.length && !generationResults.some(result => result.status === 'processing')) {
        const generationIds = new Set(generationResults.map(result => result.id))
        const completed = generationResults.flatMap((result, index) => {
          if (result.status !== 'completed') return []
          const placeholder = placeholders[index]
          return placeholder ? [{ ...placeholder, id: result.id, status: 'completed' as const, image_url: result.image_url }] : []
        })
        setImages(prev => [...completed, ...prev.filter(image => !placeholderIds.has(image.id) && !generationIds.has(image.id))])
      } else {
        // Some providers acknowledge accepted asynchronous jobs before any row is returned.
        const refreshRes = await fetch('/api/v1/ai-images')
        if (refreshRes.ok) {
          const refreshData = await refreshRes.json() as { images?: AiImageGeneration[] }
          setImages(refreshData.images ?? [])
        } else {
          removePlaceholders()
        }
      }
      if (generationFailure) return generationFailure
      return submitAccepted()
    } catch (err) {
      console.error('[AiImageStudio] Generation error:', err)
      removePlaceholders()
      return submitRefused('Failed to generate images. Please try again.')
    }
  }, [autoPlan, modelSelection, manualModel, gptQuality, gptSize, maxConcurrent])

  /** The panel has no sheet to render a refusal into, so a refusal is a toast. */
  const submitAndToast = useCallback(
    async (opts: Parameters<typeof handleGenerate>[0]): Promise<SubmitResult> => {
      const result = modelSelection === 'auto' && !autoPlan
        ? await handleConfigure(opts)
        : await handleGenerate(opts)
      if (!result.accepted) {
        toast.error(result.reason, {
          description: result.detail,
          // ENG-2251: out of usage → the plans (free) or extra usage (on a plan).
          ...(result.code === OUT_OF_USAGE_CODE ? { action: { label: moreUsage.label, onClick: () => router.push(moreUsage.href) } } : {}),
        })
      }
      return result
    },
    [autoPlan, handleConfigure, handleGenerate, modelSelection, moreUsage.href, moreUsage.label, router]
  )

  const handleDelete = useCallback(async (id: string) => {
    const res = await fetch(`/api/v1/ai-images/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      const body: unknown = await res.json().catch(() => null)
      const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : 'Could not delete image.'
      throw new Error(message)
    }
    setImages(prev => prev.filter(img => img.id !== id))
    setLightboxIndex(null)
  }, [])

  const handleRetry = useCallback((image: AiImageGeneration) => {
    const urls = parseReferenceImageUrls(image.reference_image_url)
    setReferenceImages(urls.map(url => ({ url })))
    const retryModel = manualModelFor(image)
    setManualModel(retryModel)
    setModelSelection(retryModel)
    setAutoPlan(null)
    if (image.quality) setGptQuality(image.quality)
    if (image.size === '1:1' || image.size === '9:16' || image.size === '16:9') setGptSize(image.size)
    setLightboxIndex(null)
    promptBarRef.current?.setPrompt(image.prompt)
    promptBarRef.current?.setNegativePrompt(image.negative_prompt ?? '')
  }, [])

  const restoredImage = useRef<ImageRecreation | null>(null)
  useEffect(() => {
    if (!initialRecreation || restoredImage.current === initialRecreation) return
    restoredImage.current = initialRecreation
    const item = initialRecreation
    setCreationPrompt(item.prompt)
    setReferenceImages(item.references.map(url => ({ url })))
    setManualModel(item.model)
    setModelSelection(item.model)
    setAutoPlan(null)
    if (item.quality) setGptQuality(item.quality)
    const ratio = item.size === '1024x1024' ? '1:1' : item.size === '1024x1536' || item.size === '720x1440' ? '9:16' : item.size === '1536x1024' || item.size === '1440x720' ? '16:9' : item.size
    if (ratio === '1:1' || ratio === '9:16' || ratio === '16:9') setGptSize(ratio)
    setLightboxIndex(null)
  }, [initialRecreation])

  const handleRecreate = (id: string) => {
    if (initialRecreation?.id === id) router.refresh()
    else router.push(savedRecreationUrl('image', id))
  }

  const handleCreateVariation = useCallback((image: AiImageGeneration) => {
    setReferenceImages(image.image_url ? [{ url: image.image_url }] : [])
    const variationModel = manualModelFor(image)
    setManualModel(variationModel)
    setModelSelection(variationModel)
    setAutoPlan(null)
    if (image.quality) setGptQuality(image.quality)
    if (image.size === '1:1' || image.size === '9:16' || image.size === '16:9') setGptSize(image.size)
    setLightboxIndex(null)
    promptBarRef.current?.setPrompt(image.prompt)
  }, [])

  const handleAnimate = useCallback((image: AiImageGeneration) => {
    saveCreationPrefill(animateImageToVideoPrefill(image.id))
    router.push('/dashboard/ai-videos')
  }, [router])

  const handleUpdateMetadata = useCallback(async (
    image: AiImageGeneration,
    update: { title?: string; isFavorite?: boolean },
  ) => {
    const response = await fetch(`/api/media-library/image/${image.id}/metadata`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: update.title, isFavorite: update.isFavorite }),
    })
    const body = await response.json().catch(() => ({})) as {
      error?: string
      metadata?: { displayName?: string; isFavorite?: boolean }
    }
    if (!response.ok) throw new Error(body.error || 'Could not save image metadata.')
    setImages(previous => previous.map(candidate => candidate.id === image.id ? {
      ...candidate,
      display_name: body.metadata?.displayName ?? update.title ?? candidate.display_name,
      is_favorite: body.metadata?.isFavorite ?? update.isFavorite ?? candidate.is_favorite,
    } : candidate))
  }, [])

  const refreshImagesAfterEdit = useCallback(async (sourceImageId: string) => {
    const response = await fetch('/api/v1/ai-images')
    if (!response.ok) {
      throw new Error('The edited image is ready, but the library could not refresh.')
    }
    const body = await response.json().catch(() => ({})) as { images?: AiImageGeneration[] }
    if (!Array.isArray(body.images)) {
      throw new Error('The edited image is ready, but the library returned an invalid response.')
    }
    setImages(body.images)
    const sourceIndex = body.images.findIndex(image => image.id === sourceImageId)
    setLightboxIndex(sourceIndex >= 0 ? sourceIndex : null)
    toast.success('Edited image saved to your library.')
  }, [])

  // Compute lightbox index safely (P2 #283)
  const resolvedLightboxIndex = useMemo(() => {
    if (lightboxIndex === null) return null
    const clickedImage = images[lightboxIndex]
    if (!clickedImage) return null
    const idx = lightboxImages.findIndex(img => img.id === clickedImage.id)
    return idx >= 0 ? idx : null
  }, [lightboxIndex, images, lightboxImages])

  const modelSelector = (
    <ImageModelSelector
      selectedModel={manualModel}
      onSelect={(selection) => {
        if (isConfiguring) return
        setAutoPlan(null)
        setModelSelection(selection)
        setManualModel(selection)
      }}
    />
  )

  const changeAutoSettings = () => {
    if (!autoPlan) return
    setManualModel(autoPlan.model)
    if (autoPlan.aspectRatio === '1:1' || autoPlan.aspectRatio === '9:16' || autoPlan.aspectRatio === '16:9') {
      setGptSize(autoPlan.aspectRatio)
    }
    if (autoPlan.quality === 'low' || autoPlan.quality === 'medium' || autoPlan.quality === 'high') {
      setGptQuality(autoPlan.quality)
    }
    setModelSelection(autoPlan.model)
    setAutoPlan(null)
  }

  const promptBar = (
    <ImagePromptBar
      ref={promptBarRef}
      initialPrompt={creationPrompt}
      initialSettings={initialRecreation}
      onGenerate={submitAndToast}
      isGenerating={false}
      availableSlots={availableSlots}
      isConfiguring={isConfiguring}
      isImportingReference={isImportingReference}
      isAuto={modelSelection === 'auto'}
      hasAutoPlan={autoPlan !== null}
      autoPlanPreview={autoPlan
        ? <AutoImagePlanPreview plan={autoPlan} onChangeSettings={changeAutoSettings} />
        : null}
      autoPlanCredits={autoPlan?.estimatedCredits}
      onFingerprintInputChange={invalidateAutoPlan}
      model={manualModel}
      gptQuality={gptQuality}
      gptSize={gptSize}
      onQualityChange={setGptQuality}
      onSizeChange={setGptSize}
      onModelChange={(model) => {
        setManualModel(model)
        setModelSelection(model)
      }}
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

  const imageGallery = (gallery: ReactNode) => (
    galleryPromise ? (
      <StreamedGallery
        promise={galleryPromise}
        onReady={hydrateImages}
        fallback={<GallerySkeleton label="Loading images" />}
      >
        {galleryReady ? gallery : null}
      </StreamedGallery>
    ) : gallery
  )

  const lightbox = resolvedLightboxIndex !== null && (
    <ImageLightbox
      images={lightboxImages}
      currentIndex={resolvedLightboxIndex}
      onClose={() => setLightboxIndex(null)}
      onDelete={handleDelete}
      onCreateVariation={handleCreateVariation}
      onRecreate={image => handleRecreate(image.id)}
      onRegenerate={handleRetry}
      onAnimate={handleAnimate}
      onUpdate={handleUpdateMetadata}
      onEditReady={refreshImagesAfterEdit}
    />
  )

  const selectedId = resolvedLightboxIndex !== null ? lightboxImages[resolvedLightboxIndex]?.id ?? null : null
  const stageImages = [...images].sort((a, b) => {
    const direction = resultSort === 'newest' ? -1 : 1
    return direction * (new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
  })
  return (
    <>
      <StudioShell
        responsive
        panelLabel="Image creation controls"
        stageLabel="Image creations library"
        panel={(
          <div className="flex h-full min-h-0 flex-col">
            {modelSelector}
            {promptBar}
          </div>
        )}
        stage={imageGallery(
          <NewDirectionImageStage
            images={stageImages}
            sort={resultSort}
            view={resultView}
            onSortChange={setResultSort}
            onViewChange={setResultView}
            selectedId={selectedId}
            onOpen={(image) => {
              if (image.status === 'failed') return
              setLightboxIndex(images.findIndex((candidate) => candidate.id === image.id))
            }}
            onRetry={handleRetry}
            paused={selectedId !== null}
            onUseTemplate={(prompt) => promptBarRef.current?.setPrompt(prompt)}
          />,
        )}
      />
      {lightbox}
    </>
  )
}
