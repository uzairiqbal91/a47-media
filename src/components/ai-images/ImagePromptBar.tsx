'use client'

import { useEffect, useState, forwardRef, useImperativeHandle, useRef, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Loader2, X, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { GenerateButton } from '@/components/creation/generate-button'
import { UsageCostHint } from '@/components/usage/UsageCostHint'
import { Spinner } from '@/components/ui/spinner'
import { GrowingTextarea } from '@/components/ui/growing-textarea'
import {
  imageCreditsPerImage,
  MAX_REFERENCE_IMAGES,
  MAX_PROMPT_LENGTH,
  MAX_NEGATIVE_PROMPT_LENGTH,
  maxBatchFor,
  GPT_IMAGE_2_QUALITIES,
  GPT_IMAGE_2_SIZES,
  maxReferenceImagesFor,
  overCapMessage,
  isGptImageModelId,
} from '@/lib/ai/ai-image-models'
import type { ImageSize, ImageModelId, GptImage2Quality, GptImage2Size } from '@/lib/ai/ai-image-models'
import type { SubmitResult } from '@/lib/dashboard/submit-result'
import { cn } from '@/lib/utils'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { formatUsageDollars, isExactCostImageModel } from '@/lib/usage/prices'

interface Props {
  initialPrompt?: string
  initialSettings?: { id: string; prompt: string; model: ImageModelId; negativePrompt: string; size: ImageSize; count: number }
  /**
   * Returns the submit-result contract (KTD12) so the caller can decide where a refusal
   * is shown — a toast on desktop, inside the creation sheet on a phone. The bar itself
   * does not read the result; it only has to stop swallowing it.
   */
  onGenerate: (opts: {
    prompt: string
    size: ImageSize
    count: number
    negative_prompt?: string
    watermark: boolean
    reference_image_urls?: string[]
  }) => Promise<SubmitResult>
  isGenerating?: boolean
  availableSlots?: number
  isConfiguring?: boolean
  isImportingReference?: boolean
  isAuto?: boolean
  hasAutoPlan?: boolean
  autoPlanPreview?: ReactNode
  /** The approved Auto plan's charge; the plan, not this bar, knows its quality. */
  autoPlanCredits?: number
  onFingerprintInputChange?: () => void
  model: ImageModelId
  gptQuality: GptImage2Quality
  gptSize: GptImage2Size
  onQualityChange: (q: GptImage2Quality) => void
  onSizeChange: (s: GptImage2Size) => void
  onModelChange: (model: ImageModelId) => void
  referenceImages: { url: string }[]
  onAddReference: (url: string) => void
  onRemoveReference: (index: number) => void
  onClearAllReferences: () => void
  /** Swap the pinned control for the New Direction Generate button. Today's button stays the default. */
  newDirection?: boolean
}

export interface ImagePromptBarHandle {
  setPrompt: (p: string) => void
  setNegativePrompt: (p: string) => void
}

const GPT_IMAGE_25_VARIANTS = [
  ['gpt-image-2.5-flare', 'Flare'],
  ['gpt-image-2.5-sunburst', 'Sunburst'],
] as const

export const ImagePromptBar = forwardRef<ImagePromptBarHandle, Props>(
  function ImagePromptBar({ initialPrompt, initialSettings, onGenerate, isGenerating = false, availableSlots = 4, isConfiguring = false, isImportingReference = false, isAuto = false, hasAutoPlan = false, autoPlanPreview, autoPlanCredits, onFingerprintInputChange, model, gptQuality, gptSize, onQualityChange, onSizeChange, onModelChange, referenceImages, onAddReference, onRemoveReference, onClearAllReferences, newDirection = false }, ref) {
    const [prompt, setPrompt] = useState('')
    const maxRefs = isAuto ? MAX_REFERENCE_IMAGES : maxReferenceImagesFor(model)
    // Auto configuration is deliberately one image per request: users supply only
    // the prompt and optional references, while the router chooses the model.
    const maxBatch = isAuto ? 1 : maxBatchFor(model)
    // Switching to a lower-cap model with too many refs attached blocks generation —
    // the user picks which to remove; references are never silently dropped (R7)
    const overCapBy = referenceImages.length - maxRefs
    const [count, setCount] = useState(1)
    const quantityCap = Math.min(maxBatch, availableSlots)
    const effectiveCount = Math.min(count, Math.max(quantityCap, 1))
    const [negativePrompt, setNegativePrompt] = useState('')
    const restoredSettings = useRef<typeof initialSettings>(undefined)
    useEffect(() => {
      if (!initialSettings || restoredSettings.current === initialSettings || isAuto || model !== initialSettings.model) return
      restoredSettings.current = initialSettings
      setPrompt(initialSettings.prompt)
      setNegativePrompt(initialSettings.negativePrompt)
      setCount(initialSettings.count)
    }, [initialSettings, isAuto, model])

    const [isEnhancing, setIsEnhancing] = useState(false)
    const [pendingEnhancement, setPendingEnhancement] = useState<string | null>(null)
    const [isUploading, setIsUploading] = useState(false)
    const [isDragOver, setIsDragOver] = useState(false)
    const [isSubmitting, setIsSubmitting] = useState(false)
    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const isGptImageModel = isGptImageModelId(model)
    const isGptImage25Model = model === 'gpt-image-2.5-flare' || model === 'gpt-image-2.5-sunburst'
    const usesAspectRatioControls = isGptImageModel || model === 'nano-banana-pro' || model === 'nano-banana-flash'
    const showsAdvancedSettings = isGptImageModel || model === 'seedream'
    // Seedream and Seedream Pro accept only 2K. A legacy pixel size on an old row must not be submitted.
    const size: ImageSize = usesAspectRatioControls && initialSettings?.model === model
      ? initialSettings.size
      : '2K'

    useEffect(() => {
      if (initialPrompt !== undefined) setPrompt(initialPrompt)
    }, [initialPrompt])

    useEffect(() => {
      onFingerprintInputChange?.()
    }, [prompt, count, referenceImages, onFingerprintInputChange])

    // A model switch can lower the provider batch cap. Clamp local state for the
    // visible control and derive the submit value below so a click in the same render
    // can never create too many optimistic rows or send an invalid provider request.
    useEffect(() => {
      setCount(previous => Math.min(previous, Math.max(quantityCap, 1)))
    }, [quantityCap])

    const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp']

    async function uploadReferenceFile(file: File) {
      if (!ACCEPTED_TYPES.includes(file.type)) {
        toast.error('Only JPEG, PNG, and WebP images are accepted')
        return
      }
      // Vercel API routes have a 4.5MB hard limit on request body
      const VERCEL_UPLOAD_LIMIT = 4.5 * 1024 * 1024
      if (file.size > VERCEL_UPLOAD_LIMIT) {
        toast.error('Reference image must be under 4.5MB (platform limit)')
        return
      }
      if (referenceImages.length >= maxRefs) {
        toast.error(`Maximum ${maxRefs} reference images`)
        return
      }
      setIsUploading(true)
      const formData = new FormData()
      formData.append('file', file)
      try {
        const res = await fetch('/api/v1/ai-images/upload-reference', {
          method: 'POST',
          body: formData,
        })
        if (!res.ok) {
          const data = await res.json().catch(() => ({ error: 'Upload failed' }))
          toast.error(data.error || 'Upload failed')
          return
        }
        const data = await res.json()
        onAddReference(data.url)
      } catch {
        toast.error('Failed to upload reference image')
      } finally {
        setIsUploading(false)
      }
    }

    useImperativeHandle(ref, () => ({
      setPrompt: (p: string) => {
        setPrompt(p)
        setTimeout(() => textareaRef.current?.focus(), 100)
      },
      setNegativePrompt,
    }))

    const isBusy = isGenerating || isConfiguring || isUploading || isSubmitting
    const canGenerate = prompt.trim().length > 0 && !isBusy && !isImportingReference && availableSlots > 0 && overCapBy <= 0
    const creditCost = isAuto && autoPlanCredits !== undefined
      ? autoPlanCredits
      : effectiveCount * imageCreditsPerImage(model, isGptImageModelId(model) ? gptQuality : null)
    // ENG-1142: a GPT image holds this and settles to its exact cost, so it reads "up to".
    const exactCost = isExactCostImageModel(String(model))

    const handleSubmit = () => {
      if (!canGenerate) return
      if (newDirection) setIsSubmitting(true)
      void onGenerate({
        prompt,
        size,
        count: effectiveCount,
        negative_prompt: negativePrompt.trim() || undefined,
        watermark: false,
        reference_image_urls: referenceImages.length > 0 ? referenceImages.map(r => r.url) : undefined,
      }).finally(() => setIsSubmitting(false))
    }

    const handleKeyDown = (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && canGenerate) {
        e.preventDefault()
        handleSubmit()
      }
    }

    async function handleEnhancePrompt() {
      if (isEnhancing || prompt.trim().length === 0) return
      setIsEnhancing(true)
      try {
        const res = await fetch('/api/v1/ai-images/enhance-prompt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: prompt.trim(),
            model: isAuto ? 'auto' : model,
            referenceImageUrls: referenceImages.length > 0 ? referenceImages.map(r => r.url) : undefined,
          }),
        })
        if (!res.ok) {
          const { error } = await res.json().catch(() => ({ error: 'Enhancement failed' }))
          toast.error(error ?? 'Failed to enhance prompt')
          return
        }
        const { enhancedPrompt } = await res.json()
        if (enhancedPrompt) setPendingEnhancement(enhancedPrompt)
      } catch {
        toast.error('Failed to enhance prompt. Please try again.')
      } finally {
        setIsEnhancing(false)
      }
    }

    return (
      // `flex-1 min-h-0`, not `h-full`: the model selector is a sibling above
      // this in the panel's flex column, so `h-full` made the bar as tall as
      // the WHOLE panel starting 58px down — the pinned Generate button hung
      // that far below the fold and could not be scrolled to.
      <div className="flex flex-col flex-1 min-h-0">
        {/* ── ONE scroll region: prompt and settings together ──
            Three fixed bands with only the settings scrolling meant a tall
            prompt ate the settings' height. Generate stays pinned below. */}
        <div className="flex-1 overflow-y-auto min-h-0">
        {/* ── Prompt ── */}
        <div className={cn('py-5 lg:border-b lg:border-border', newDirection ? 'px-0' : 'px-6')}>
          <div className="flex items-center justify-between mb-2">
            <label htmlFor="image-prompt" className="text-sm font-semibold text-foreground">
              Describe your image
            </label>
            <span className="text-[10px] text-muted-foreground tabular-nums">
              {prompt.length}/{MAX_PROMPT_LENGTH}
            </span>
          </div>
          <GrowingTextarea
            ref={textareaRef}
            id="image-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value.slice(0, MAX_PROMPT_LENGTH))}
            onKeyDown={handleKeyDown}
            placeholder="Describe the image you want to create..."
            minRows={3}
            maxRows={12}
            expandLabel="Edit image prompt"
            wrapperClassName="w-full"
            // Roughly half the panel — the settings share this scroll region.
            // `lg:` because that panel is desktop-only; below it this bar
            // renders in the mobile creation sheet, whose own `dvh` cap
            // governs. See the twin comment in VideoGeneratorForm.
            className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/40 lg:max-h-[45vh] lg:rounded-lg"
          />

          {/* Enhancement preview */}
          {pendingEnhancement && (
            <div className="mt-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[10px] font-medium text-primary uppercase tracking-wide">Enhanced version</span>
                <span className="text-[10px] text-muted-foreground tabular-nums">
                  {pendingEnhancement.length}/{MAX_PROMPT_LENGTH}
                </span>
              </div>
              <p className="text-xs text-foreground/80 leading-relaxed mb-2.5 max-h-24 overflow-y-auto">
                {pendingEnhancement}
              </p>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setPrompt(pendingEnhancement)
                    setPendingEnhancement(null)
                  }}
                  className="flex-1 rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
                >
                  Use this
                </button>
                <button
                  type="button"
                  onClick={() => setPendingEnhancement(null)}
                  className="flex-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted/50 transition-colors"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {prompt.trim().length > 0 && !pendingEnhancement && (
            <div className="flex justify-end mt-2">
              <button
                type="button"
                onClick={handleEnhancePrompt}
                disabled={isEnhancing || isBusy}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors border border-primary/30 text-primary hover:bg-primary/10 ${
                  (isEnhancing || isBusy) ? 'opacity-50 cursor-not-allowed' : ''
                }`}
              >
                {isEnhancing ? (
                  <>
                    <Spinner className="h-3 w-3" />
                    Enhancing...
                  </>
                ) : (
                  <>
                    <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
                    </svg>
                    Enhance prompt
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {/* ── Settings ── */}
        <div className={cn('space-y-4 py-5', newDirection ? 'px-0' : 'px-6')}>
          {/* Shared GPT/Gemini aspect-ratio controls stay visible because shape is a primary choice. */}
          {!isAuto && usesAspectRatioControls && (
            <div>
              <label className="text-xs font-medium text-foreground mb-2 block">Aspect ratio</label>
              <div className="flex gap-1.5">
                {(Object.entries(GPT_IMAGE_2_SIZES) as [GptImage2Size, string][]).map(([s, label]) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={gptSize === s}
                    onClick={() => onSizeChange(s)}
                    disabled={isBusy}
                    className={cn(
                      'rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors lg:rounded-lg',
                      gptSize === s
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border bg-background text-muted-foreground hover:border-primary/50',
                      isBusy && 'opacity-50 cursor-not-allowed',
                    )}
                  >
                    {label.split(' (')[0]}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Reference images — Seedream up to 14, Pro and GPT Image 2 up to 10 */}
          <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs text-muted-foreground">
                  Reference images{referenceImages.length > 0 && ` (${referenceImages.length}/${maxRefs})`}
                </label>
                {referenceImages.length > 1 && (
                  <button
                    type="button"
                    onClick={onClearAllReferences}
                    className="text-[10px] text-destructive hover:text-destructive/80 transition-colors"
                  >
                    Clear all
                  </button>
                )}
              </div>

              {/* Thumbnail grid — two columns below `lg` so a 320px screen gets thumbnails
                  big enough to tell apart, and so the remove control has somewhere to put
                  a 44px hit area without covering its own thumbnail. */}
              {referenceImages.length > 0 && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 mb-2">
                  {referenceImages.map((img, index) => (
                    <div key={index} className="relative group">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={img.url}
                        alt={`Reference ${index + 1}`}
                        className="h-16 w-full rounded-md object-cover border border-border"
                      />
                      {/* R3/R4 — a phone never delivers the hover this used to wait
                          for, so below `lg` it is always on, with a 44px hit area
                          around a 20px badge (§12 sizes the target, not the paint).
                          From `lg` up it is the original 16px reveal-on-hover dot. */}
                      <button
                        type="button"
                        onClick={() => onRemoveReference(index)}
                        aria-label={`Remove reference image ${index + 1}`}
                        className="absolute -top-3 -right-3 flex h-11 w-11 items-center justify-center transition-opacity lg:-top-1 lg:-right-1 lg:h-4 lg:w-4 lg:opacity-0 lg:group-hover:opacity-100"
                      >
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-destructive-foreground lg:h-4 lg:w-4">
                          <X className="h-3 w-3 lg:h-2.5 lg:w-2.5" aria-hidden="true" />
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Upload area (click + drag-and-drop) */}
              {referenceImages.length < maxRefs && (
                <label
                  className={`flex cursor-pointer items-center gap-2 rounded-xl border-2 border-dashed px-4 py-2.5 transition-colors lg:rounded-lg ${
                    isDragOver
                      ? 'border-primary bg-primary/5'
                      : 'border-border/50 hover:border-primary/50'
                  } ${isUploading ? 'opacity-50 pointer-events-none' : ''}`}
                  onDragOver={(e) => { e.preventDefault(); setIsDragOver(true) }}
                  onDragEnter={(e) => { e.preventDefault(); setIsDragOver(true) }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={async (e) => {
                    e.preventDefault()
                    setIsDragOver(false)
                    const files = Array.from(e.dataTransfer.files)
                    let added = 0
                    for (const file of files) {
                      if (referenceImages.length + added >= maxRefs) break
                      await uploadReferenceFile(file)
                      added++
                    }
                  }}
                >
                  {isUploading ? (
                    <Loader2 className="h-4 w-4 animate-spin text-muted-foreground/50" />
                  ) : (
                    <Upload className="h-4 w-4 text-muted-foreground/50" />
                  )}
                  <span className="text-xs text-muted-foreground">
                    {isDragOver
                      ? 'Drop images here'
                      : isUploading
                        ? 'Uploading...'
                        : referenceImages.length === 0
                          ? 'Add reference image (optional)'
                          : 'Add another reference'}
                  </span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    className="hidden"
                    onChange={async (e) => {
                      const files = Array.from(e.target.files || [])
                      let added = 0
                      for (const file of files) {
                        if (referenceImages.length + added >= maxRefs) break
                        await uploadReferenceFile(file)
                        added++
                      }
                      e.target.value = ''
                    }}
                  />
                </label>
              )}
            </div>

          {/* Slow/provider-limited models are one output per request. */}
          {maxBatch === 1 ? (
            !isAuto && (
              <p className="text-xs text-muted-foreground">
                Generates 1 image per request{isGptImageModel && ' — GPT Image models can take 2–3 minutes.'}
              </p>
            )
          ) : quantityCap > 0 ? (
            <div>
              <label className="text-xs text-muted-foreground mb-2 block">Quantity</label>
              <div className="flex gap-1.5">
                {Array.from({ length: quantityCap }, (_, i) => i + 1).map(n => (
                  <button key={n} type="button" onClick={() => setCount(n)} disabled={isBusy}
                    aria-pressed={count === n}
                    className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors lg:rounded-md ${
                      count === n
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                    }`}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {!isAuto && showsAdvancedSettings && (
            <Accordion type="single" collapsible className="rounded-2xl border border-border bg-card px-3 lg:rounded-xl">
              <AccordionItem value="advanced" className="border-b-0">
                <AccordionTrigger className="py-3 text-sm font-medium hover:no-underline">
                  Advanced settings
                </AccordionTrigger>
                <AccordionContent className="space-y-4 pb-4 pt-1">
                  {isGptImage25Model && (
                    <div>
                      <label className="mb-2 block text-xs font-medium text-foreground">Model</label>
                      <div className="flex gap-1.5">
                        {GPT_IMAGE_25_VARIANTS.map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            aria-pressed={model === id}
                            onClick={() => onModelChange(id)}
                            className={cn(
                              'rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors lg:rounded-lg',
                              model === id
                                ? 'border-primary bg-primary/10 text-primary'
                                : 'border-border bg-background text-muted-foreground hover:border-primary/50',
                            )}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                        Flare is faster for quick iterations. Sunburst prioritizes visual quality for final images.
                      </p>
                    </div>
                  )}
                  {isGptImageModel && (
                    <div>
                      <label className="mb-2 block text-xs font-medium text-foreground">Quality</label>
                      <div className="flex gap-1.5">
                        {(Object.entries(GPT_IMAGE_2_QUALITIES) as [GptImage2Quality, string][]).map(([q, label]) => (
                          <button
                            key={q}
                            type="button"
                            aria-pressed={gptQuality === q}
                            onClick={() => onQualityChange(q)}
                            disabled={isBusy}
                            className={cn(
                              'rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors lg:rounded-lg',
                              gptQuality === q
                                ? 'border-primary bg-primary/10 text-primary'
                                : 'border-border bg-background text-muted-foreground hover:border-primary/50',
                              isBusy && 'cursor-not-allowed opacity-50',
                            )}
                          >
                            {label.split(' — ')[0]}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {model === 'seedream' && (
                    <div>
                      <label htmlFor="image-negative-prompt" className="mb-2 block text-xs font-medium text-foreground">
                        Negative prompt
                      </label>
                      <textarea
                        id="image-negative-prompt"
                        value={negativePrompt}
                        maxLength={MAX_NEGATIVE_PROMPT_LENGTH}
                        rows={3}
                        disabled={isBusy}
                        onChange={(event) => setNegativePrompt(event.target.value)}
                        placeholder="What should the image avoid?"
                        className="w-full resize-none rounded-xl border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 lg:rounded-lg"
                      />
                    </div>
                  )}
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          )}
        </div>

        </div>
        {/* ── end of the scroll region ── */}

        {/* ── Pinned generate button ── */}
        <div className={cn('py-4 lg:border-t lg:border-border', newDirection ? 'px-0' : 'px-6')}>
          {isAuto && hasAutoPlan && autoPlanPreview}
          {overCapBy > 0 && (
            <p className="mb-2 text-xs text-destructive">
              {overCapMessage(model, referenceImages.length)}
            </p>
          )}
          {availableSlots === 0 && (
            <p className="mb-2 text-center text-xs text-amber-500">All image slots are in use — wait for one to finish.</p>
          )}
          {newDirection ? (
            <GenerateButton
              onClick={handleSubmit}
              state={isConfiguring || isGenerating || isSubmitting ? 'loading' : canGenerate ? 'default' : 'disabled'}
              credits={exactCost ? `up to ${formatUsageDollars(creditCost)}` : formatUsageDollars(creditCost)}
              label={isAuto && !hasAutoPlan ? 'Configure' : 'Generate'}
              loadingLabel={isConfiguring ? 'Configuring…' : 'Generating…'}
            />
          ) : (
          <Button
            onClick={handleSubmit}
            disabled={!canGenerate}
            className="min-h-12 w-full rounded-xl text-base font-semibold shadow-sm shadow-primary/20 transition-shadow hover:shadow-md lg:rounded-sm"
          >
            {isConfiguring ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Configuring...
              </>
            ) : isGenerating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
                Generating...
              </>
            ) : isAuto && !hasAutoPlan ? (
              <>Configure</>
            ) : (
              <>Generate {effectiveCount} {effectiveCount === 1 ? 'image' : 'images'} · {exactCost ? 'up to ' : ''}{formatUsageDollars(creditCost)}</>
            )}
          </Button>
          )}
          {/* ENG-1142 (b): "about X% of your week" when this uses more than 2% of it. */}
          {!(isAuto && !hasAutoPlan) && <UsageCostHint cents={creditCost} upTo={exactCost} className="mt-2 text-center" />}
        </div>
      </div>
    )
  }
)
