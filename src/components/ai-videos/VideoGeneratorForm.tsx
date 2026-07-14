'use client'

import { useState, useEffect, useRef, forwardRef, useImperativeHandle } from 'react'
import { toast } from 'sonner'
import { Sparkles, Zap, X as XIcon, Volume2, Music, ChevronDown, Upload, Loader2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { AI_VIDEO_MODELS, getDefaultOptions, calculateVideoCreditCost, isSeedance2, type ModelId } from '@/lib/ai/ai-video-models'
import { ModelTabSelector } from './ModelTabSelector'
import { ReferenceUploadZone, type UploadedReference, type Seedance2Mode } from './ReferenceUploadZone'
import type { SubmitFormData } from './AiVideoStudio'
import {
  MAX_FILE_SIZE_MB_BYTEPLUS,
  MAX_FILE_SIZE_MB_DASHSCOPE,
  validateImageDimensions,
} from './video-form/image-constants'
import { FrameUploadSlot } from './video-form/FrameUploadSlot'
import { ImageDropZone } from './video-form/ImageDropZone'
import { ToggleSwitch } from './video-form/ToggleSwitch'
import { RatioSelector, DurationSlider, ResolutionPills, QuantityPills } from './video-form/OptionControls'

interface VideoGeneratorFormProps {
  onSubmit: (data: SubmitFormData) => Promise<void>
  isSubmitting: boolean
  prefillData?: Partial<SubmitFormData> | null
  availableSlots: number
}

export interface VideoGeneratorFormHandle {
  focusPrompt: () => void
}

// ── Main Component ───────────────────────────────────────────

export const VideoGeneratorForm = forwardRef<VideoGeneratorFormHandle, VideoGeneratorFormProps>(
function VideoGeneratorForm({ onSubmit, isSubmitting, prefillData, availableSlots }, ref) {
  const [selectedModelId, setSelectedModelId] = useState<ModelId>('seedance-2-0')
  const [prompt, setPrompt] = useState('')
  const [negativePrompt, setNegativePrompt] = useState('')
  const [options, setOptions] = useState<Record<string, unknown>>(getDefaultOptions('seedance-2-0'))
  const [isEnhancing, setIsEnhancing] = useState(false)
  // Enhance undo + anti-compounding: snapshot the prompt BEFORE the first enhance,
  // and remember the last enhance output. Re-enhancing an UNEDITED enhanced prompt
  // re-rolls from the original (never enhances the enhanced → no compounding), and
  // "Undo" reverts to the original. Cleared on edit-chain reset / prefill / reset.
  const [originalPrompt, setOriginalPrompt] = useState<string | null>(null)
  const [lastEnhanced, setLastEnhanced] = useState<string | null>(null)

  // Seedance-specific frame uploads
  const [firstFrameUrl, setFirstFrameUrl] = useState<string | null>(null)
  const [lastFrameUrl, setLastFrameUrl] = useState<string | null>(null)
  const [isUploadingFirst, setIsUploadingFirst] = useState(false)
  const [isUploadingLast, setIsUploadingLast] = useState(false)

  // I2V image upload
  const [i2vImageUrl, setI2vImageUrl] = useState<string | null>(null)
  const [isUploadingI2v, setIsUploadingI2v] = useState(false)

  // R2V reference images (up to 5)
  const [r2vImageUrls, setR2vImageUrls] = useState<string[]>([])
  // Gemini attach (optional): images sent as parts; Omni infers the task (matches Google's own UX)
  const [geminiImageUrls, setGeminiImageUrls] = useState<string[]>([])
  const [isUploadingGemini, setIsUploadingGemini] = useState(false)
  const [isUploadingR2v, setIsUploadingR2v] = useState(false)

  // Seedance 2.0 multimodal references
  const [s2Mode, setS2Mode] = useState<Seedance2Mode>('none')
  const [s2References, setS2References] = useState<UploadedReference[]>([])

  // Audio upload (T2V + I2V)
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [audioFileName, setAudioFileName] = useState<string | null>(null)
  const [isUploadingAudio, setIsUploadingAudio] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useImperativeHandle(ref, () => ({
    focusPrompt: () => textareaRef.current?.focus(),
  }))

  const modelConfig = AI_VIDEO_MODELS[selectedModelId]
  // Use a loose type for options so we can access dynamic keys without TS union narrowing issues
  const modelOptions = modelConfig.options as Record<string, { type: string; choices?: readonly string[]; labels?: readonly string[]; default: unknown; min?: number; max?: number; step?: number; help?: string }>
  const maxPromptChars = modelConfig.maxPromptChars
  const maxNegativeChars = modelConfig.maxNegativePromptChars
  const promptLength = prompt.length
  const promptPercentage = (promptLength / maxPromptChars) * 100

  // Model capability flags — declared early so handlers below can reference them
  const isSeedance = selectedModelId === 'seedance-1-5'
  const isSeedance2Model = isSeedance2(selectedModelId)
  const isI2V = 'requiresImage' in modelConfig && modelConfig.requiresImage === true
  const isR2V = 'requiresReferences' in modelConfig && modelConfig.requiresReferences === true
  const supportsAudio = 'supportsAudio' in modelConfig && modelConfig.supportsAudio === true

  // Reset options when model changes
  function handleModelChange(newModelId: ModelId) {
    setSelectedModelId(newModelId)
    setOptions(getDefaultOptions(newModelId))
    // Clear model-specific uploads
    setFirstFrameUrl(null)
    setLastFrameUrl(null)
    setI2vImageUrl(null)
    setR2vImageUrls([])
    setGeminiImageUrls([])
    setS2Mode('none')
    setS2References([])
    setAudioUrl(null)
    setAudioFileName(null)
  }

  // Apply prefill data when "Try Again" is clicked
  useEffect(() => {
    if (prefillData) {
      if (prefillData.prompt !== undefined) {
        setPrompt(prefillData.prompt)
        setOriginalPrompt(null) // fresh base from Try Again → drop any enhance-undo state
        setLastEnhanced(null)
      }
      if (prefillData.negativePrompt !== undefined) setNegativePrompt(prefillData.negativePrompt ?? '')
      if (prefillData.options) setOptions(prefillData.options)
      if (prefillData.model && prefillData.model in AI_VIDEO_MODELS) {
        setSelectedModelId(prefillData.model as ModelId)
      }
      // Seedance frames
      if (prefillData.options?.firstFrameUrl) setFirstFrameUrl(prefillData.options.firstFrameUrl as string)
      if (prefillData.options?.lastFrameUrl) setLastFrameUrl(prefillData.options.lastFrameUrl as string)
      // I2V
      if (prefillData.options?.imgUrl) setI2vImageUrl(prefillData.options.imgUrl as string)
      // R2V
      if (Array.isArray(prefillData.options?.media)) setR2vImageUrls((prefillData.options.media as Array<{ url: string }>).map(m => m.url))
      // Audio
      if (prefillData.options?.audioUrl) {
        setAudioUrl(prefillData.options.audioUrl as string)
        setAudioFileName('audio (retry)')
      }
      // Seedance 2.0 references
      if (Array.isArray(prefillData.options?.references)) {
        const refs = prefillData.options.references as Array<{ type: string; url: string; role: string; fileName?: string }>
        const restored = refs.map(r => ({
          type: r.type as 'image' | 'video' | 'audio',
          url: r.url,
          role: r.role as UploadedReference['role'],
          fileName: r.fileName ?? `${r.type} (reuse)`,
        }))
        setS2References(restored)
        // Auto-detect mode from restored references
        if (restored.some(r => r.role === 'first_frame' || r.role === 'last_frame')) {
          setS2Mode('first_last_frame')
        } else if (restored.length > 0) {
          setS2Mode('reference')
        }
      }
    }
  }, [prefillData])

  function handleOptionChange(key: string, value: unknown) {
    setOptions(prev => ({ ...prev, [key]: value }))
  }

  const isDashScopeModel = modelConfig.provider === 'dashscope'
  const isGoogleModel = modelConfig.provider === 'google'
  const maxFileSizeMB = isDashScopeModel ? MAX_FILE_SIZE_MB_DASHSCOPE : MAX_FILE_SIZE_MB_BYTEPLUS

  // Multi-file upload handler for ImageDropZone (I2V + R2V)
  async function handleMultiFileUpload(slot: 'i2v' | 'r2v' | 'gimg', files: File[]) {
    for (const file of files) {
      await handleFrameUpload(slot, file)
    }
  }

  async function handleFrameUpload(slot: 'first' | 'last' | 'i2v' | 'r2v' | 'gimg', file: File) {
    if (file.size > maxFileSizeMB * 1024 * 1024) {
      const sizeMB = (file.size / (1024 * 1024)).toFixed(1)
      toast.error(`Image is too large (${sizeMB} MB). Maximum file size is ${maxFileSizeMB} MB.`)
      return
    }

    const { valid, error: dimError } = await validateImageDimensions(file)
    if (!valid) {
      toast.error(dimError ?? 'Invalid image dimensions')
      return
    }

    const setUploading = slot === 'first' ? setIsUploadingFirst
      : slot === 'last' ? setIsUploadingLast
      : slot === 'i2v' ? setIsUploadingI2v
      : slot === 'gimg' ? setIsUploadingGemini
      : setIsUploadingR2v
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch('/api/ai-videos/upload-frame', { method: 'POST', body: formData })
      if (!res.ok) {
        if (res.status === 413) {
          toast.error(`Image too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Maximum is 4MB. Resize or compress the image.`)
          return
        }
        const { error } = await res.json().catch(() => ({ error: 'Upload failed' }))
        toast.error(error ?? 'Failed to upload image')
        return
      }
      const { url } = await res.json()
      if (slot === 'first') setFirstFrameUrl(url)
      else if (slot === 'last') setLastFrameUrl(url)
      else if (slot === 'i2v') setI2vImageUrl(url)
      else if (slot === 'r2v') setR2vImageUrls(prev => [...prev, url])
      else if (slot === 'gimg') setGeminiImageUrls(prev => [...prev, url])
    } finally {
      setUploading(false)
    }
  }

  async function handleEnhancePrompt() {
    if (isEnhancing || prompt.trim().length === 0) return
    // Enhance from the ORIGINAL base, not the enhanced text, so re-clicking re-rolls
    // a fresh enhancement instead of compounding (and stays under the input cap). If
    // the user edited since the last enhance, that edited text becomes the new base.
    const editedSinceEnhance = lastEnhanced !== null && prompt !== lastEnhanced
    const base = !editedSinceEnhance && originalPrompt !== null ? originalPrompt : prompt
    if (editedSinceEnhance || originalPrompt === null) setOriginalPrompt(base)
    setIsEnhancing(true)
    try {
      const res = await fetch('/api/ai-videos/enhance-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: base.trim(),
          model: selectedModelId,
          generateAudio: Boolean(options.generateAudio),
          duration: options.duration || 5,
          firstFrameUrl: firstFrameUrl || undefined,
          lastFrameUrl: lastFrameUrl || undefined,
          referenceImageUrl: undefined,
          ...(isSeedance2Model && s2References.length > 0 && {
            references: s2References.map(r => ({ type: r.type, url: r.url, role: r.role })),
          }),
        }),
      })
      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: 'Enhancement failed' }))
        toast.error(error ?? 'Failed to enhance prompt')
        return
      }
      const { enhancedPrompt } = await res.json()
      if (enhancedPrompt) {
        setPrompt(enhancedPrompt)
        setLastEnhanced(enhancedPrompt)
      }
    } catch {
      toast.error('Failed to enhance prompt. Please try again.')
    } finally {
      setIsEnhancing(false)
    }
  }

  // Revert to the pre-enhance original (shown only after an enhance changed the text).
  function handleUndoEnhance() {
    if (originalPrompt === null) return
    setPrompt(originalPrompt)
    setOriginalPrompt(null)
    setLastEnhanced(null)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (isSubmitting || promptLength === 0 || promptLength > maxPromptChars) return
    if (isUploadingFirst || isUploadingLast || isUploadingI2v || isUploadingR2v || isUploadingAudio || isUploadingGemini) return

    // I2V requires an image
    if (isI2V && !i2vImageUrl) {
      toast.error('Please upload an image to animate.')
      return
    }

    // R2V requires at least one reference
    if (isR2V && r2vImageUrls.length === 0) {
      toast.error('Please upload at least one reference image.')
      return
    }

    const submitOptions: Record<string, unknown> = { ...options }

    // Seedance 1.5 frame URLs
    if (selectedModelId === 'seedance-1-5') {
      if (firstFrameUrl) submitOptions.firstFrameUrl = firstFrameUrl
      if (lastFrameUrl) submitOptions.lastFrameUrl = lastFrameUrl
    }

    // Seedance 2.0 multimodal references
    if (isSeedance2Model && s2References.length > 0) {
      submitOptions.references = s2References.map(r => ({
        type: r.type,
        url: r.url,
        role: r.role,
        fileName: r.fileName,
      }))
    }

    // I2V image
    if (isI2V && i2vImageUrl) {
      submitOptions.imgUrl = i2vImageUrl
    }

    // R2V references
    if (isR2V && r2vImageUrls.length > 0) {
      submitOptions.media = r2vImageUrls.map((url, i) => ({ type: 'image', url, name: `ref_${i + 1}.jpg` }))
    }

    // Gemini attach (optional): images sent as parts; Omni infers the task
    if (isGoogleModel && geminiImageUrls.length > 0) {
      submitOptions.referenceUrls = geminiImageUrls
    }

    // Audio (T2V + I2V)
    if (audioUrl && supportsAudio) {
      submitOptions.audioUrl = audioUrl
    }

    await onSubmit({
      prompt,
      negativePrompt: isSeedance2Model ? undefined : (negativePrompt.trim() || undefined),
      model: selectedModelId,
      options: submitOptions,
    })

    setPrompt('')
    setOriginalPrompt(null)
    setLastEnhanced(null)
    setNegativePrompt('')
    setOptions(getDefaultOptions(selectedModelId))
    setFirstFrameUrl(null)
    setLastFrameUrl(null)
    setI2vImageUrl(null)
    setR2vImageUrls([])
    setGeminiImageUrls([])
    setS2Mode('none')
    setS2References([])
    setAudioUrl(null)
    setAudioFileName(null)
  }

  async function handleAudioUpload(file: File) {
    const MAX_AUDIO_SIZE = 15 * 1024 * 1024
    if (file.size > MAX_AUDIO_SIZE) {
      toast.error(`Audio file is too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Maximum is 15 MB.`)
      return
    }
    const validTypes = ['audio/mpeg', 'audio/wav', 'audio/x-wav']
    if (!validTypes.includes(file.type)) {
      toast.error('Audio must be WAV or MP3.')
      return
    }

    setIsUploadingAudio(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await fetch('/api/ai-videos/upload-audio', { method: 'POST', body: formData })
      if (!res.ok) {
        const data = await res.json().catch(() => ({ error: 'Upload failed' }))
        toast.error(data.error || 'Failed to upload audio')
        return
      }
      const { url } = await res.json()
      setAudioUrl(url)
      setAudioFileName(file.name)
    } catch {
      toast.error('Failed to upload audio')
    } finally {
      setIsUploadingAudio(false)
    }
  }

  const durationSec = Number(options.duration ?? 5)
  const quantity = Math.min(Number(options.quantity ?? 1), 4)
  const resolution = String(options.resolution ?? '720p')

  // Credit cost preview
  const perVideoCost = calculateVideoCreditCost(selectedModelId, durationSec, resolution)
  const totalCreditCost = perVideoCost * quantity

  // Check which options this model has (isSeedance/isSeedance2Model/isI2V/isR2V/supportsAudio declared above)
  const hasRatio = 'ratio' in modelOptions
  const hasDuration = 'duration' in modelOptions
  const hasResolution = 'resolution' in modelOptions
  const hasQuantity = 'quantity' in modelOptions
  const hasGenerateAudio = 'generateAudio' in modelOptions
  const hasPromptExtend = 'promptExtend' in modelOptions

  return (
    <form onSubmit={handleSubmit} className="flex flex-col h-full">
      {/* ── Model Selector ── */}
      <div className="px-4 pt-4 pb-2">
        <ModelTabSelector selectedModel={selectedModelId} onSelect={handleModelChange} />
      </div>

      {/* ── ZONE 1: Fixed prompt top ── */}
      <div className="px-6 py-4 border-b border-border">
        <div className="flex items-center justify-between mb-2">
          <label htmlFor="prompt" className="text-sm font-semibold text-foreground">
            {isI2V ? 'Describe the motion' : isR2V ? 'Describe the scene' : 'Describe your video'}
          </label>
          <div className="flex items-center gap-2">
            {isSeedance2Model && (
              <a
                href="https://docs.byteplus.com/en/docs/ModelArk/2222480"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[10px] text-muted-foreground/50 hover:text-primary transition-colors"
              >
                Prompt guide ↗
              </a>
            )}
            {isGoogleModel && (
              <a
                href="https://ai.google.dev/gemini-api/docs/omni"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[10px] text-muted-foreground/50 hover:text-primary transition-colors"
              >
                Prompt guide ↗
              </a>
            )}
            {promptLength > 0 && (
              <span className={cn(
                'text-xs tabular-nums',
                promptPercentage >= 100 ? 'text-destructive font-medium' :
                promptPercentage >= 90  ? 'text-amber-500' :
                'text-muted-foreground'
              )}>
                {promptLength} / {maxPromptChars}
              </span>
            )}
          </div>
        </div>
        <textarea
          ref={textareaRef}
          id="prompt"
          rows={3}
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder={
            isI2V ? 'The subject slowly turns to face the camera, hair blowing in the wind...'
            : isR2V ? 'The character walks through a neon-lit cyberpunk street at night...'
            : isGoogleModel ? 'A cinematic aerial push-in over a newsroom at night, warm light, ambient hum — single unbroken shot...'
            : 'A cinematic aerial shot of a newsroom at night, warm lights glowing through glass windows...'
          }
          className={cn(
            'w-full rounded-lg border px-3 py-2.5 text-sm resize-none',
            'bg-background text-foreground placeholder:text-muted-foreground/60',
            'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            'transition-colors',
            promptLength > maxPromptChars ? 'border-destructive' : 'border-input'
          )}
          maxLength={maxPromptChars + 100}
        />

        {/* Enhance prompt button — Seedance only (Wan uses DashScope's native prompt_extend) */}
        {/* Disabled when video/audio refs are attached — can't analyze those, would produce blind guesses */}
        {(isSeedance || isSeedance2Model) && prompt.trim().length > 0 && (() => {
          const hasVideoOrAudioRefs = s2References.some(r => r.type === 'video' || r.type === 'audio')
          return (
            <div className="flex items-center justify-end gap-2 mt-2">
              {originalPrompt !== null && prompt !== originalPrompt && (
                <Button
                  type="button" variant="ghost" size="sm"
                  onClick={handleUndoEnhance}
                  disabled={isEnhancing || isSubmitting}
                  className="gap-1 text-[10px] h-6 px-1.5 text-muted-foreground hover:text-foreground"
                  title="Revert to your prompt before enhancing"
                >
                  <Undo2 className="h-3 w-3" />
                  Undo
                </Button>
              )}
              {hasVideoOrAudioRefs && (
                <span className="text-[10px] text-muted-foreground/60">
                  Use [Video 1], [Audio 1] in your prompt
                </span>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleEnhancePrompt}
                disabled={isEnhancing || isSubmitting || hasVideoOrAudioRefs}
                className="gap-1 text-[10px] h-6 px-1.5 text-primary border-primary/30 hover:bg-primary/10 hover:text-primary disabled:opacity-40"
                title={hasVideoOrAudioRefs ? 'Enhance is not available when video or audio references are attached' : undefined}
              >
                {isEnhancing ? (
                  <>
                    <Spinner className="h-3 w-3" />
                    Enhancing...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3 w-3" />
                    {isSeedance2Model ? 'Enhance (Seedance 2.0)' : isSeedance ? 'Enhance (1.5)' : 'Enhance'}
                  </>
                )}
              </Button>
            </div>
          )
        })()}
      </div>

      {/* ── ZONE 2: Scrollable settings ── */}
      <div className="flex-1 overflow-y-auto min-h-0 px-6 py-5 space-y-4">
        {/* I2V: Image upload (required) — drag-and-drop */}
        {isI2V && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">
              Source image <span className="text-destructive">*</span>
            </label>
            <ImageDropZone
              urls={i2vImageUrl ? [i2vImageUrl] : []}
              maxFiles={1}
              isUploading={isUploadingI2v}
              onUpload={(files) => handleMultiFileUpload('i2v', files)}
              onClear={() => setI2vImageUrl(null)}
              maxSizeMB={maxFileSizeMB}
              helpText="Upload an image to animate. Aspect ratio is derived from image dimensions."
            />
          </div>
        )}

        {/* R2V: Reference images (required, up to 5) — drag-and-drop, multi-select */}
        {isR2V && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">
              Reference images <span className="text-destructive">*</span>
            </label>
            <ImageDropZone
              urls={r2vImageUrls}
              maxFiles={5}
              isUploading={isUploadingR2v}
              onUpload={(files) => handleMultiFileUpload('r2v', files)}
              onClear={(i) => setR2vImageUrls(prev => prev.filter((_, j) => j !== i))}
              maxSizeMB={maxFileSizeMB}
              helpText="Upload 1–5 reference images for character-consistent generation."
            />
          </div>
        )}

        {/* Gemini attach (optional): one image zone — Omni infers the task from what you add */}
        {isGoogleModel && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">
              Add images <span className="text-muted-foreground/50">(optional)</span>
            </label>
            <ImageDropZone
              urls={geminiImageUrls}
              maxFiles={4}
              isUploading={isUploadingGemini}
              onUpload={(files) => handleMultiFileUpload('gimg', files)}
              onClear={(i) => setGeminiImageUrls(prev => prev.filter((_, j) => j !== i))}
              maxSizeMB={maxFileSizeMB}
              helpText="Attach images to guide the video — Omni uses them as context/subjects."
            />
          </div>
        )}

        {/* Seedance 2.0: Mode selector + references */}
        {isSeedance2Model && (
          <ReferenceUploadZone
            references={s2References}
            onChange={setS2References}
            mode={s2Mode}
            onModeChange={setS2Mode}
            disabled={isSubmitting}
          />
        )}

        {/* Seedance 1.5: Frame guides */}
        {isSeedance && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">Frame guides</label>
            <div className="flex items-start gap-3">
              <FrameUploadSlot
                label="First frame"
                url={firstFrameUrl}
                isUploading={isUploadingFirst}
                onUpload={(file) => handleFrameUpload('first', file)}
                onClear={() => setFirstFrameUrl(null)}
              />
              <FrameUploadSlot
                label="Last frame"
                url={lastFrameUrl}
                isUploading={isUploadingLast}
                onUpload={(file) => handleFrameUpload('last', file)}
                onClear={() => setLastFrameUrl(null)}
              />
              <div className="flex-1 min-w-0">
                <p className="text-[11px] text-muted-foreground leading-snug">
                  Guide start and end motion.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Aspect ratio (icon-grid for Seedance, pill-group for Wan T2V) */}
        {hasRatio && (
          <RatioSelector
            option={modelOptions.ratio}
            value={String(options.ratio ?? modelOptions.ratio.default)}
            onChange={(v) => handleOptionChange('ratio', v)}
          />
        )}

        {/* Duration — Omni decides its own length (~10s), so show it as info, not a slider */}
        {hasDuration && isGoogleModel && (
          <div className="flex items-center justify-between">
            <label className="text-xs text-muted-foreground">Duration</label>
            <span className="text-xs text-muted-foreground">~10s (set by the model)</span>
          </div>
        )}
        {hasDuration && !isGoogleModel && (
          <DurationSlider
            option={modelOptions.duration}
            value={durationSec}
            onChange={(v) => handleOptionChange('duration', v)}
          />
        )}

        {/* Omni always includes audio (no toggle) — say so, so users don't hunt for one */}
        {isGoogleModel && (
          <div className="flex items-center gap-2">
            <Volume2 className="h-3.5 w-3.5 text-muted-foreground" />
            <label className="text-xs text-muted-foreground">Audio generated automatically</label>
          </div>
        )}

        {/* Output sound toggle */}
        {hasGenerateAudio && (
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Volume2 className="h-3.5 w-3.5 text-muted-foreground" />
              <label className="text-xs text-muted-foreground">Output sound</label>
            </div>
            <ToggleSwitch
              checked={Boolean(options.generateAudio)}
              onChange={(v) => handleOptionChange('generateAudio', v)}
              label="Output sound"
            />
          </div>
        )}

        {/* Prompt extend toggle (Wan models — DashScope native) */}
        {hasPromptExtend && (
          <div className="flex items-center justify-between">
            <div>
              <label className="text-xs text-muted-foreground">Prompt Extend</label>
              <p className="text-[10px] text-muted-foreground/60">DashScope expands your prompt automatically</p>
            </div>
            <ToggleSwitch
              checked={Boolean(options.promptExtend)}
              onChange={(v) => handleOptionChange('promptExtend', v)}
              label="Prompt Extend"
            />
          </div>
        )}

        {/* Advanced Settings (audio upload) */}
        {supportsAudio && (
          <>
            <button
              type="button"
              onClick={() => setShowAdvanced(prev => !prev)}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors w-full"
            >
              <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', showAdvanced && 'rotate-180')} />
              Advanced Settings
              {audioUrl && <Music className="h-3 w-3 text-primary ml-auto" />}
            </button>

            {showAdvanced && (
              <div className="space-y-3 pl-1">
                <div>
                  <label className="text-xs text-muted-foreground mb-1.5 block">Custom audio track</label>
                  <p className="text-[10px] text-muted-foreground/60 mb-2">
                    WAV or MP3, max 15 MB. Replaces AI-generated audio.
                  </p>

                  {audioUrl ? (
                    <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2">
                      <Music className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span className="text-xs text-foreground truncate flex-1">{audioFileName}</span>
                      <button
                        type="button"
                        onClick={() => { setAudioUrl(null); setAudioFileName(null) }}
                        className="text-muted-foreground hover:text-destructive transition-colors"
                      >
                        <XIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : isUploadingAudio ? (
                    <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-3">
                      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">Uploading audio...</span>
                    </div>
                  ) : (
                    <label className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-3 cursor-pointer hover:border-primary/50 hover:bg-muted/30 transition-colors">
                      <Upload className="h-4 w-4 text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">Drop audio file or click to browse</span>
                      <input
                        type="file"
                        accept="audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0]
                          if (file) handleAudioUpload(file)
                          e.target.value = ''
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        <div className="border-b border-border" />

        {/* Resolution pills */}
        {hasResolution && (
          <ResolutionPills
            option={modelOptions.resolution}
            value={resolution}
            onChange={(v) => handleOptionChange('resolution', v)}
          />
        )}

        {/* Quantity */}
        {hasQuantity && (
          <QuantityPills
            option={modelOptions.quantity}
            value={quantity}
            onChange={(v) => handleOptionChange('quantity', v)}
          />
        )}

        {/* Negative prompt — not supported for Seedance 2.0 (undocumented) */}
        {!isSeedance2Model && <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="negative-prompt" className="text-xs text-muted-foreground">
              Negative prompt
            </label>
            {negativePrompt.length > 0 && (
              <span className={cn(
                'text-[10px] tabular-nums',
                negativePrompt.length > maxNegativeChars ? 'text-destructive font-medium' : 'text-muted-foreground'
              )}>
                {negativePrompt.length} / {maxNegativeChars}
              </span>
            )}
          </div>
          <textarea
            id="negative-prompt"
            rows={2}
            value={negativePrompt}
            onChange={e => setNegativePrompt(e.target.value)}
            placeholder="blurry, low quality, watermark..."
            className={cn(
              'w-full rounded-lg border px-3 py-2 text-sm resize-none',
              'bg-background text-foreground placeholder:text-muted-foreground',
              'focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary',
              'transition-colors',
              negativePrompt.length > maxNegativeChars ? 'border-destructive' : 'border-input'
            )}
            maxLength={maxNegativeChars + 100}
          />
        </div>}
      </div>

      {/* ── ZONE 3: Pinned generate button ── */}
      <div className="px-6 py-4 border-t border-border">
        {/* Credit cost breakdown */}
        {promptLength > 0 && (
          <div className="mb-3 rounded-lg bg-muted/50 px-3 py-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {durationSec}s × {resolution}{quantity > 1 ? ` × ${quantity}` : ''}
              </span>
              <span className="font-semibold text-foreground">
                {totalCreditCost} credit{totalCreditCost !== 1 ? 's' : ''}
              </span>
            </div>
            {isDashScopeModel && (
              <p className="text-[10px] text-muted-foreground/70 mt-0.5">
                DashScope models use more credits than Seedance
              </p>
            )}
          </div>
        )}

        {isGoogleModel && !isSubmitting && (
          <p className="text-[10px] text-muted-foreground/70 mb-2 text-center">
            Gemini generates in one pass — this takes ~30–40s. Keep this tab open.
          </p>
        )}
        {availableSlots === 0 && !isSubmitting && (
          <p className="text-xs text-amber-500 mb-2 text-center">All slots in use — wait for a video to finish.</p>
        )}
        <Button
          type="submit"
          disabled={
            isSubmitting ||
            promptLength === 0 ||
            promptLength > maxPromptChars ||
            negativePrompt.length > maxNegativeChars ||
            isUploadingFirst ||
            isUploadingLast ||
            isUploadingI2v ||
            isUploadingR2v ||
            isUploadingAudio ||
            isUploadingGemini ||
            (isI2V && !i2vImageUrl) ||
            (isR2V && r2vImageUrls.length === 0) ||
            availableSlots === 0
          }
          className="w-full gap-1.5"
        >
          {isSubmitting ? (
            <>
              <Spinner className="h-4 w-4" />
              {isGoogleModel ? 'Generating (~30s)…' : 'Generating...'}
            </>
          ) : (
            <>
              <Zap className="h-4 w-4" />
              Generate{quantity > 1 ? ` ×${quantity}` : ''}
              <span className="text-xs opacity-70">({totalCreditCost} cr)</span>
            </>
          )}
        </Button>
      </div>
    </form>
  )
})

VideoGeneratorForm.displayName = 'VideoGeneratorForm'
