'use client'

import { useState, useEffect, useRef, useCallback, forwardRef, useImperativeHandle } from 'react'
import { toast } from 'sonner'
import { Sparkles, Zap, X as XIcon, Volume2, Music, ChevronDown, Upload, Loader2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { GrowingTextarea } from '@/components/ui/growing-textarea'
import { cn } from '@/lib/utils'
import { AI_VIDEO_MODELS, getDefaultOptions, calculateVideoCreditCost, getVideoModelSelection, isSeedance2, klingMotionCapSeconds, SEEDANCE_REFERENCE_VIDEO_HOLD_SECONDS, WAN3_REFERENCE_VIDEO_HOLD_SECONDS, type ModelId, lockedRatioForReferences } from '@/lib/ai/ai-video-models'
import { ModelTabSelector } from './ModelTabSelector'
import { ReferenceUploadZone, type UploadedReference, type Seedance2Mode } from './ReferenceUploadZone'
import type { SubmitFormData } from './AiVideoStudio'
import type { SubmitResult } from '@/lib/dashboard/submit-result'
import {
  MAX_FILE_SIZE_MB_BYTEPLUS,
  MAX_FILE_SIZE_MB_DASHSCOPE,
  validateImageDimensions,
} from './video-form/image-constants'
import { FrameUploadSlot } from './video-form/FrameUploadSlot'
import { ImageDropZone } from './video-form/ImageDropZone'
import { ToggleSwitch } from './video-form/ToggleSwitch'
import { RatioSelector, DurationSlider, ResolutionPills, QuantityPills } from './video-form/OptionControls'
import { calculateSeedance25ReservationCredits } from '@/lib/ai/seedance-2-5-pricing'
import { classifySeedance25InputTier } from '@/lib/ai/ai-video-providers'

interface VideoGeneratorFormProps {
  /**
   * The submit-result contract (KTD12): `{ accepted: true }`, or a refusal carrying its
   * reason. The form keeps every input on a refusal. The caller decides where the reason
   * is shown — a toast on desktop, inside the creation sheet on a phone.
   */
  onSubmit: (data: SubmitFormData) => Promise<SubmitResult>
  isSubmitting: boolean
  isImportingReference?: boolean
  prefillData?: Partial<SubmitFormData> | null
  availableSlots: number
}

export interface VideoGeneratorFormHandle {
  focusPrompt: () => void
}

/**
 * Carry the operator's configured options onto a sibling model, keeping only what the new model
 * actually declares and still accepts. Anything unknown, out-of-range, or off-enum falls back to
 * the new model's registry default — the fallback direction is always "the new model's own
 * value", so this can never smuggle an illegal option into a submit.
 */
function carryOverOptions(
  previous: Record<string, unknown>,
  defaults: Record<string, unknown>,
  modelId: ModelId,
): Record<string, unknown> {
  const spec = AI_VIDEO_MODELS[modelId].options as Record<string, {
    type: string; choices?: readonly string[]; default: unknown; min?: number; max?: number
  }>
  const carried: Record<string, unknown> = { ...defaults }
  for (const [key, value] of Object.entries(previous)) {
    const field = spec[key]
    if (!field) continue
    if (field.choices) {
      if (typeof value === 'string' && field.choices.includes(value)) carried[key] = value
    } else if (typeof value === 'number') {
      const min = typeof field.min === 'number' ? field.min : -Infinity
      const max = typeof field.max === 'number' ? field.max : Infinity
      if (Number.isFinite(value) && value >= min && value <= max) carried[key] = value
    } else if (typeof value === 'boolean' && typeof field.default === 'boolean') {
      carried[key] = value
    }
  }
  return carried
}

export function mediaReferencesBlockEnhance(modelId: ModelId, references: UploadedReference[]): boolean {
  const hasVideoOrAudio = references.some(reference => reference.type === 'video' || reference.type === 'audio')
  return hasVideoOrAudio && modelId !== 'seedance-2-5'
}

/**
 * The ratio this request will actually be submitted with when the model forces one, else
 * undefined (the user picks). PRESENTATIONAL ONLY — the form does not rewrite the payload; the
 * API route and the provider client apply the same shared rule, so there is exactly one copy of
 * it. Keyed on the uploaded references, never on the picker MODE: "first & last frame" selected
 * with nothing uploaded submits a plain text-to-video request, which is not frame-constrained.
 */
export function lockedRatioForRequest(modelId: ModelId, references: UploadedReference[]): string | undefined {
  return lockedRatioForReferences(modelId, references)
}

/** True when a first frame is actually present — the caption must not promise one that is not. */
export function requestHasFirstFrame(references: UploadedReference[]): boolean {
  return references.some(reference => reference.role === 'first_frame')
}

// ── Main Component ───────────────────────────────────────────

export const VideoGeneratorForm = forwardRef<VideoGeneratorFormHandle, VideoGeneratorFormProps>(
function VideoGeneratorForm({ onSubmit, isSubmitting, isImportingReference = false, prefillData, availableSlots }, ref) {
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
  // Seedance 1.5 style/subject reference. The model is hidden, so this only ever arrives from a
  // retry and has no upload control — but it must still round-trip explicitly: handleSubmit now
  // strips every media key out of `options` before rebuilding, so without a home in state the
  // reference would be silently dropped and the "same again" retry would render a different
  // subject at full price, with nothing in the UI to show what changed.
  const [legacyReferenceImageUrl, setLegacyReferenceImageUrl] = useState<string | null>(null)

  // I2V image upload
  const [i2vImageUrl, setI2vImageUrl] = useState<string | null>(null)
  const [isUploadingI2v, setIsUploadingI2v] = useState(false)

  // R2V reference images (up to 5)
  const [r2vImageUrls, setR2vImageUrls] = useState<string[]>([])
  const [r2vVideoUrl, setR2vVideoUrl] = useState<string | null>(null)
  const [r2vVideoDurationSec, setR2vVideoDurationSec] = useState<number | null>(null)
  const [isUploadingR2vVideo, setIsUploadingR2vVideo] = useState(false)
  // Gemini attach (optional): images sent as parts; Omni infers the task (matches Google's own UX)
  const [geminiImageUrls, setGeminiImageUrls] = useState<string[]>([])
  const [isUploadingGemini, setIsUploadingGemini] = useState(false)
  // Gemini has two modes: 'generate' (text/image) and 'edit' (transform an uploaded video)
  const [geminiMode, setGeminiMode] = useState<'generate' | 'edit'>('generate')
  const [geminiEditVideoUrl, setGeminiEditVideoUrl] = useState<string | null>(null)
  const [geminiEditDurationSec, setGeminiEditDurationSec] = useState<number | null>(null) // source length → billed duration
  const [isUploadingEditVideo, setIsUploadingEditVideo] = useState(false)
  const [isUploadingR2v, setIsUploadingR2v] = useState(false)

  // Seedance 2.0 multimodal references
  const [s2Mode, setS2Mode] = useState<Seedance2Mode>('none')
  const [s2References, setS2References] = useState<UploadedReference[]>([])

  // Kling Omni scene/style reference images (optional, cap from registry maxReferenceImages).
  // Kling frames reuse firstFrameUrl/lastFrameUrl above (same upload endpoint, same slots).
  const [klingRefUrls, setKlingRefUrls] = useState<string[]>([])
  const [isUploadingKlingRef, setIsUploadingKlingRef] = useState(false)

  // Kling Motion Control: required motion reference video + appearance image
  const [motionVideoUrl, setMotionVideoUrl] = useState<string | null>(null)
  const [motionImageUrl, setMotionImageUrl] = useState<string | null>(null)
  // Reference length, measured client-side off the preview element. Stored with the row so
  // the lightbox can explain a short follow (Kling keeps only clean continuous motion).
  const [motionVideoDurationSec, setMotionVideoDurationSec] = useState<number | null>(null)
  const [isUploadingMotionVideo, setIsUploadingMotionVideo] = useState(false)
  const [isUploadingMotionImage, setIsUploadingMotionImage] = useState(false)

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
  const lockedRatio = lockedRatioForRequest(selectedModelId, s2References)
  const isI2V = 'requiresImage' in modelConfig && modelConfig.requiresImage === true
  const isR2V = 'requiresReferences' in modelConfig && modelConfig.requiresReferences === true
  const supportsAudio = 'supportsAudio' in modelConfig && modelConfig.supportsAudio === true
  // Kling capability flags (R12: config-driven, never model-ID comparisons). Provider-scoped
  // because seedance-2-0 also declares supportsFirstLastFrame but renders its own zone.
  const isKlingProvider = modelConfig.provider === 'kling'
  const klingSupportsFrames = isKlingProvider && 'supportsFirstLastFrame' in modelConfig && modelConfig.supportsFirstLastFrame === true
  const klingSupportsRefs = isKlingProvider && 'supportsReferenceImages' in modelConfig && modelConfig.supportsReferenceImages === true
  const klingMaxRefs = klingSupportsRefs && 'maxReferenceImages' in modelConfig && typeof modelConfig.maxReferenceImages === 'number'
    ? modelConfig.maxReferenceImages : 0
  const klingMotion = isKlingProvider && 'motionControl' in modelConfig && modelConfig.motionControl === true

  const clearModelSpecificInputs = useCallback(() => {
    setFirstFrameUrl(null)
    setLastFrameUrl(null)
    setI2vImageUrl(null)
    setR2vImageUrls([])
    setR2vVideoUrl(null)
    setR2vVideoDurationSec(null)
    setGeminiImageUrls([])
    setGeminiMode('generate')
    setGeminiEditVideoUrl(null)
    setGeminiEditDurationSec(null)
    setS2Mode('none')
    setS2References([])
    setKlingRefUrls([])
    setMotionVideoUrl(null)
    setMotionImageUrl(null)
    setMotionVideoDurationSec(null)
    setAudioUrl(null)
    setAudioFileName(null)
    setLegacyReferenceImageUrl(null)
  }, [])

  // Reset options when model changes.
  //
  // Within one family the Version and Mode pills are presented as sub-toggles of a single
  // product ("Wan · 2.7 · Image to video"), so a blanket reset to registry defaults reads as a
  // bug: the operator sets 10s/1080P/×2, clicks "Image to video" to attach a source image, and
  // silently gets a 5s 720P single clip. Carry each previously-set option across only when the
  // NEW model declares that option and the value is still legal for it — everything else falls
  // back to the new model's default, so an unsupported or out-of-range value can never survive.
  // Switching family stays a full reset: those really are different products.
  function handleModelChange(newModelId: ModelId) {
    if (newModelId === selectedModelId) return
    const defaults = getDefaultOptions(newModelId)
    const sameFamily = getVideoModelSelection(newModelId).family === getVideoModelSelection(selectedModelId).family
    setSelectedModelId(newModelId)
    setOptions(sameFamily ? carryOverOptions(options, defaults, newModelId) : defaults)
    clearModelSpecificInputs()
  }

  // Apply prefill data when "Try Again" is clicked
  useEffect(() => {
    if (prefillData) {
      clearModelSpecificInputs()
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
      // Seedance/Kling frames
      if (prefillData.options?.firstFrameUrl) setFirstFrameUrl(prefillData.options.firstFrameUrl as string)
      if (prefillData.options?.lastFrameUrl) setLastFrameUrl(prefillData.options.lastFrameUrl as string)
      // Seedance 1.5 style/subject reference — no control renders it, so state is its only home
      if (typeof prefillData.options?.referenceImageUrl === 'string' && prefillData.options.referenceImageUrl) {
        setLegacyReferenceImageUrl(prefillData.options.referenceImageUrl)
      }
      // Kling Omni reference images
      if (Array.isArray(prefillData.options?.referenceImageUrls)) {
        setKlingRefUrls((prefillData.options.referenceImageUrls as unknown[]).filter((u): u is string => typeof u === 'string'))
      }
      // Kling Motion Control inputs
      if (typeof prefillData.options?.motionVideoUrl === 'string') setMotionVideoUrl(prefillData.options.motionVideoUrl)
      if (typeof prefillData.options?.motionImageUrl === 'string') setMotionImageUrl(prefillData.options.motionImageUrl)
      if (typeof prefillData.options?.motionVideoDurationSec === 'number') setMotionVideoDurationSec(prefillData.options.motionVideoDurationSec)
      // I2V
      if (prefillData.options?.imgUrl) setI2vImageUrl(prefillData.options.imgUrl as string)
      // R2V
      if (Array.isArray(prefillData.options?.media)) {
        const media = prefillData.options.media as Array<{ type?: string; url: string; durationSec?: number }>
        setR2vImageUrls(media.filter(m => m.type !== 'video' && m.type !== 'reference_video').map(m => m.url))
        const video = media.find(m => m.type === 'video' || m.type === 'reference_video')
        if (video) {
          setR2vVideoUrl(video.url)
          setR2vVideoDurationSec(typeof video.durationSec === 'number' ? video.durationSec : null)
        }
      }
      // Audio
      if (prefillData.options?.audioUrl) {
        setAudioUrl(prefillData.options.audioUrl as string)
        setAudioFileName('audio (retry)')
      }
      // Gemini references/edit media must be restored into visible state. Submit rebuilding
      // below intentionally ignores hidden media fields left in the generic options object.
      if (Array.isArray(prefillData.options?.referenceUrls)) {
        setGeminiImageUrls((prefillData.options.referenceUrls as unknown[]).filter((u): u is string => typeof u === 'string'))
      }
      if (typeof prefillData.options?.editVideoUrl === 'string' && prefillData.options.editVideoUrl) {
        setGeminiMode('edit')
        setGeminiEditVideoUrl(prefillData.options.editVideoUrl)
      }
      // Seedance 2.0 references
      if (Array.isArray(prefillData.options?.references)) {
        const refs = prefillData.options.references as Array<{ type: string; url: string; role: string; fileName?: string; durationSec?: number }>
        const restored = refs.map(r => ({
          type: r.type as 'image' | 'video' | 'audio',
          url: r.url,
          role: r.role as UploadedReference['role'],
          fileName: r.fileName ?? `${r.type} (reuse)`,
          ...(typeof r.durationSec === 'number' && { durationSec: r.durationSec }),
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
  }, [prefillData, clearModelSpecificInputs])

  function handleOptionChange(key: string, value: unknown) {
    setOptions(prev => ({ ...prev, [key]: value }))
  }

  const isDashScopeModel = modelConfig.provider === 'dashscope'
  const isGoogleModel = modelConfig.provider === 'google'
  const isGoogleEdit = isGoogleModel && geminiMode === 'edit'
  const maxFileSizeMB = isDashScopeModel ? MAX_FILE_SIZE_MB_DASHSCOPE : MAX_FILE_SIZE_MB_BYTEPLUS

  // Multi-file upload handler for ImageDropZone (I2V + R2V + Kling refs)
  async function handleMultiFileUpload(slot: 'i2v' | 'r2v' | 'gimg' | 'kref', files: File[]) {
    for (const file of files) {
      await handleFrameUpload(slot, file)
    }
  }

  async function handleFrameUpload(slot: 'first' | 'last' | 'i2v' | 'r2v' | 'gimg' | 'kref' | 'mimg', file: File) {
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
      : slot === 'kref' ? setIsUploadingKlingRef
      : slot === 'mimg' ? setIsUploadingMotionImage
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
      else if (slot === 'kref') setKlingRefUrls(prev => prev.length < klingMaxRefs ? [...prev, url] : prev)
      else if (slot === 'mimg') setMotionImageUrl(url)
    } finally {
      setUploading(false)
    }
  }

  // Shared signed-URL video uploader (bypasses Vercel's 4.5MB body limit). Used by Gemini
  // edit and Kling Motion Control. Returns the public URL, or null on failure (toasts shown).
  async function uploadVideoViaSignedUrl(file: File): Promise<string | null> {
    if (!['video/mp4', 'video/quicktime'].includes(file.type)) { toast.error('Video must be MP4 or MOV.'); return null }
    if (file.size > 50 * 1024 * 1024) { toast.error('Video must be under 50 MB.'); return null }
    // Retry transient 5xx (e.g. Supabase storage "503 Service Unavailable") with a
    // fresh signed URL each attempt (signed upload URLs are single-use).
    for (let attempt = 1; attempt <= 3; attempt++) {
      const signRes = await fetch('/api/ai-videos/upload-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, fileSize: file.size, contentType: file.type }),
      })
      if (!signRes.ok) { const d = await signRes.json().catch(() => ({})); toast.error(d.error || 'Failed to start upload'); return null }
      const { signedUrl, publicUrl } = await signRes.json()
      const up = await fetch(signedUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file })
      if (up.ok) { return publicUrl }
      const detail = await up.text().catch(() => '')
      console.error(`[video upload] PUT failed (attempt ${attempt}/3):`, up.status, file.type, `${(file.size / 1024 / 1024).toFixed(1)}MB`, detail.slice(0, 120))
      if (up.status === 413) { toast.error('Video too large (max 50 MB).'); return null }
      if (up.status < 500 || attempt === 3) {
        toast.error(up.status >= 500
          ? 'Storage is temporarily unavailable — please try again in a moment.'
          : `Upload failed (${up.status}): ${detail.slice(0, 120) || 'storage error'}`)
        return null
      }
      await new Promise(r => setTimeout(r, 800 * attempt)) // transient 5xx → back off + retry
    }
    return null
  }

  // Gemini edit: upload a video via the shared signed-URL flow
  async function handleEditVideoUpload(file: File) {
    setIsUploadingEditVideo(true)
    try {
      const url = await uploadVideoViaSignedUrl(file)
      if (url) setGeminiEditVideoUrl(url)
    } finally {
      setIsUploadingEditVideo(false)
    }
  }

  // Kling Motion Control: motion reference video via the shared signed-URL flow
  async function handleMotionVideoUpload(file: File) {
    setIsUploadingMotionVideo(true)
    try {
      const url = await uploadVideoViaSignedUrl(file)
      if (url) setMotionVideoUrl(url)
    } finally {
      setIsUploadingMotionVideo(false)
    }
  }

  async function handleR2vVideoUpload(file: File) {
    if (r2vImageUrls.length >= 5) {
      toast.error('Remove one reference image before adding a video (maximum 5 references).')
      return
    }
    setIsUploadingR2vVideo(true)
    try {
      const duration = await new Promise<number>((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file)
        const video = document.createElement('video')
        video.preload = 'metadata'
        video.onloadedmetadata = () => {
          URL.revokeObjectURL(objectUrl)
          resolve(video.duration)
        }
        video.onerror = () => {
          URL.revokeObjectURL(objectUrl)
          reject(new Error('Could not read video duration'))
        }
        video.src = objectUrl
      })
      if (!Number.isFinite(duration) || duration < 1 || duration > 15) {
        toast.error('Reference video must be between 1 and 15 seconds.')
        return
      }
      if (duration + Number(options.duration ?? 5) > 30) {
        toast.error('Reference video and generated video must total no more than 30 seconds.')
        return
      }
      const url = await uploadVideoViaSignedUrl(file)
      if (url) {
        setR2vVideoUrl(url)
        setR2vVideoDurationSec(duration)
      }
    } catch {
      toast.error('Could not read the reference video. Please use a valid MP4 or MOV file.')
    } finally {
      setIsUploadingR2vVideo(false)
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
            references: s2References.map(r => ({
              type: r.type,
              url: r.url,
              role: r.role,
              ...(r.durationSec !== undefined && { durationSec: r.durationSec }),
            })),
          }),
          // Kling: MC's appearance image (the contract is "restate the outfit", so enhance
          // must SEE the character); Omni's style refs inform the scene/style description.
          ...(klingMotion && motionImageUrl && { motionImageUrl }),
          ...(klingMotion && { characterOrientation: (options.characterOrientation ?? 'video') }),
          ...(klingSupportsRefs && klingRefUrls.length > 0 && { referenceImageUrls: klingRefUrls }),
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
<<<<<<< HEAD
    if (isSubmitting || isImportingReference || promptLength === 0 || promptLength > maxPromptChars) return
    if (isUploadingFirst || isUploadingLast || isUploadingI2v || isUploadingR2v || isUploadingAudio || isUploadingGemini || isUploadingEditVideo || isUploadingKlingRef || isUploadingMotionVideo || isUploadingMotionImage) return
=======
    if (isSubmitting || promptLength === 0 || promptLength > maxPromptChars) return
    if (isUploadingFirst || isUploadingLast || isUploadingI2v || isUploadingR2v || isUploadingR2vVideo || isUploadingAudio || isUploadingGemini || isUploadingEditVideo || isUploadingKlingRef || isUploadingMotionVideo || isUploadingMotionImage) return
>>>>>>> c4f69f56 (Protect WAN reference-video margin with provider usage)

    // I2V requires an image
    if (isI2V && !i2vImageUrl) {
      toast.error('Please upload an image to animate.')
      return
    }

    // R2V requires at least one reference
    if (isR2V && r2vImageUrls.length === 0 && !r2vVideoUrl) {
      toast.error('Please upload at least one reference image or video.')
      return
    }

    // Gemini edit requires a video
    if (isGoogleEdit && !geminiEditVideoUrl) {
      toast.error('Upload a video to edit.')
      return
    }

    // Motion Control requires both inputs
    if (klingMotion && (!motionVideoUrl || !motionImageUrl)) {
      toast.error('Motion Control needs a motion video and an appearance image.')
      return
    }

    const submitOptions: Record<string, unknown> = { ...options }

    // No ratio override here on purpose. The strict-frame ratio rule lives server-side (the API
    // route normalizes before persisting, the provider client backstops every other caller), so
    // the client sends what the user chose and the one authoritative copy of the rule decides.

    // Media fields are rebuilt only from the currently visible controls below. This prevents
    // a retry or previous mode from submitting hidden uploads that the user cannot inspect.
    for (const key of [
      'firstFrameUrl', 'lastFrameUrl', 'referenceImageUrl', 'referenceImageUrls',
      'motionVideoUrl', 'motionImageUrl', 'motionVideoDurationSec', 'references',
      'imgUrl', 'img_url', 'media', 'referenceUrls', 'editVideoUrl', 'audioUrl',
    ]) {
      delete submitOptions[key]
    }

    // Seedance 1.5 / Kling frame URLs (Kling gated on its registry capability flag)
    if (selectedModelId === 'seedance-1-5' || klingSupportsFrames) {
      if (firstFrameUrl) submitOptions.firstFrameUrl = firstFrameUrl
      if (lastFrameUrl) submitOptions.lastFrameUrl = lastFrameUrl
    }

    // Seedance 1.5 style/subject reference, carried through a retry (every key stripped above
    // needs a rebuild here or it is dropped — see legacyReferenceImageUrl).
    if (selectedModelId === 'seedance-1-5' && legacyReferenceImageUrl) {
      submitOptions.referenceImageUrl = legacyReferenceImageUrl
    }

    // Kling Omni scene/style reference images
    if (klingSupportsRefs && klingRefUrls.length > 0) {
      submitOptions.referenceImageUrls = klingRefUrls
    }

    // Kling Motion Control inputs (characterOrientation already rides in options state)
    if (klingMotion) {
      submitOptions.motionVideoUrl = motionVideoUrl
      submitOptions.motionImageUrl = motionImageUrl
      // Display metadata only — billing never trusts this (the cap is orientation-pinned
      // server-side); it lets the lightbox explain a short follow against the reference.
      if (motionVideoDurationSec) submitOptions.motionVideoDurationSec = motionVideoDurationSec
    }

    // Seedance 2.0 multimodal references
    if (isSeedance2Model && s2References.length > 0) {
      submitOptions.references = s2References.map(r => ({
        type: r.type,
        url: r.url,
        role: r.role,
        fileName: r.fileName,
        ...(r.durationSec !== undefined && { durationSec: r.durationSec }),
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
    if (selectedModelId === 'wan3.0-r2v' && r2vVideoUrl && r2vVideoDurationSec) {
      submitOptions.media = [
        ...((submitOptions.media as Array<Record<string, unknown>> | undefined) ?? []),
        { type: 'video', url: r2vVideoUrl, name: 'reference.mp4', durationSec: r2vVideoDurationSec },
      ]
    }

    // Gemini: edit sends the uploaded video; generate sends optional image parts (task inferred)
    if (isGoogleModel && geminiMode === 'edit') {
      submitOptions.editVideoUrl = geminiEditVideoUrl
    } else if (isGoogleModel && geminiImageUrls.length > 0) {
      submitOptions.referenceUrls = geminiImageUrls
    }
    // Billed duration: 10 for generate, the source clip's length for edit
    if (isGoogleModel) submitOptions.duration = durationSec

    // Audio (T2V + I2V)
    if (audioUrl && supportsAudio) {
      submitOptions.audioUrl = audioUrl
    }

    const result = await onSubmit({
      prompt,
      negativePrompt: isSeedance2Model ? undefined : (negativePrompt.trim() || undefined),
      model: selectedModelId,
      options: submitOptions,
    })

    // Only clear on an accepted submit. A rejection (402 insufficient credits, 429 rate limit,
    // a 400 from a guard) used to run this reset anyway, throwing away the prompt and every
    // upload — including multi-MB motion reference videos — for a job that never started.
    if (!result?.accepted) return

    setPrompt('')
    setOriginalPrompt(null)
    setLastEnhanced(null)
    setNegativePrompt('')
    setOptions(getDefaultOptions(selectedModelId))
    // One clearing list, not a hand-copy of it: a media state added to the helper but missed
    // here would survive into the NEXT generation as an input the operator never chose.
    clearModelSpecificInputs()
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

  // Generate: Omni is fixed ~10s → bill 10. Edit: output ≈ source length → bill the
  // uploaded video's duration (rounded up, capped at 10), falling back to 10 until it loads.
  // Motion Control bills the orientation cap upfront, NOT options.duration (which the form
  // hides for this model). Falling through to options.duration quoted 30 credits on an
  // image-orientation job the server charges 10 for. Shared helper so the two cannot drift.
  const durationSec = isGoogleEdit ? (geminiEditDurationSec ?? 10)
    : isGoogleModel ? 10
    : klingMotion ? klingMotionCapSeconds(options.characterOrientation ?? 'video')
    : Number(options.duration ?? 5)
  const quantity = Math.min(Number(options.quantity ?? 1), 4)
  const resolution = String(options.resolution ?? '720p')

  // Credit cost preview
  const hasSeedanceVideoInput = isSeedance2Model
    && s2References.some(ref => ref.role === 'reference_video' || ref.type === 'video')
  const hasWan3VideoInput = selectedModelId === 'wan3.0-r2v' && Boolean(r2vVideoUrl)
  const estimateDurationSec = isSeedance2Model && durationSec === -1 ? 15 : durationSec
  const seedance25References = s2References.map(reference => ({
    type: reference.type,
    role: reference.role,
    url: reference.url,
    ...(reference.durationSec !== undefined && { durationSec: reference.durationSec }),
  }))
  const seedance25Tier = selectedModelId === 'seedance-2-5'
    ? classifySeedance25InputTier(seedance25References)
    : undefined
  const seedance25ReferenceSeconds = seedance25References.reduce(
    (sum, reference) => reference.role === 'reference_video' ? sum + (reference.durationSec ?? 0) : sum,
    0,
  )
  const perVideoCost = seedance25Tier
    ? calculateSeedance25ReservationCredits(estimateDurationSec, seedance25Tier, seedance25ReferenceSeconds)
    : calculateVideoCreditCost(
        selectedModelId,
        estimateDurationSec,
        resolution,
        hasSeedanceVideoInput
          ? SEEDANCE_REFERENCE_VIDEO_HOLD_SECONDS
          : hasWan3VideoInput
            ? WAN3_REFERENCE_VIDEO_HOLD_SECONDS
            : 0,
      )
  const totalCreditCost = perVideoCost * quantity
  // Check which options this model has (isSeedance/isSeedance2Model/isI2V/isR2V/supportsAudio declared above)
  const hasRatio = 'ratio' in modelOptions
  const hasDuration = 'duration' in modelOptions
  const hasResolution = 'resolution' in modelOptions
  const hasQuantity = 'quantity' in modelOptions
  const hasVariableQuantity = hasQuantity
    && (modelOptions.quantity.max ?? 4) > (modelOptions.quantity.min ?? 1)
  const hasGenerateAudio = 'generateAudio' in modelOptions
  const hasPromptExtend = 'promptExtend' in modelOptions

  return (
    <form onSubmit={handleSubmit} className="flex flex-col h-full">
      {/* ── ONE scroll region: model, prompt and settings together ──
          These used to be three fixed bands with only the settings scrolling,
          which meant every pixel the prompt grew was taken out of the settings
          band — a tall prompt left the aspect ratio and duration controls in a
          ~160px slot. Generate stays pinned below; everything above it scrolls
          as one, and the prompt's own ceiling (max-h below) keeps it from
          pushing the settings off the first screenful. */}
      <div className="flex-1 overflow-y-auto min-h-0">
      {/* ── Model Selector ── */}
      <div className="px-4 pt-4 pb-2">
        <ModelTabSelector
          selectedModel={selectedModelId}
          onSelect={handleModelChange}
        />
      </div>

      {/* Gemini: Generate | Edit video mode toggle */}
      {isGoogleModel && (
        <div className="px-6 pt-3 -mb-1">
          <div className="flex w-fit gap-1 rounded-lg bg-muted p-0.5">
            {(['generate', 'edit'] as const).map(m => (
              <button
                key={m}
                type="button"
                onClick={() => setGeminiMode(m)}
                className={cn(
                  'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                  geminiMode === m ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {m === 'generate' ? 'Generate' : 'Edit video'}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Prompt ── */}
      <div className="px-6 py-4 lg:border-b lg:border-border">
        <div className="flex items-center justify-between mb-2">
          <label htmlFor="prompt" className="text-sm font-semibold text-foreground">
            {isGoogleEdit ? 'Describe the edit' : isI2V ? 'Describe the motion' : isR2V ? 'Describe the scene' : klingMotion ? 'Describe outfit, scene & extras' : 'Describe your video'}
          </label>
          <div className="flex items-center gap-2">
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
        <GrowingTextarea
          ref={textareaRef}
          id="prompt"
          // Enhance rewrites `prompt` without a keystroke; GrowingTextarea
          // re-measures off the value, so the box follows the longer text.
          minRows={3}
          maxRows={14}
          expandLabel="Edit video prompt"
          wrapperClassName="w-full"
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          placeholder={
            isGoogleEdit ? 'Make the mirror ripple when she touches it. Keep everything else the same...'
            : klingMotion ? 'A man in an emerald green suit, dancing in a sunlit plaza, palm trees behind... (motion comes from your video)'
            : isI2V ? 'The subject slowly turns to face the camera, hair blowing in the wind...'
            : isR2V ? 'The character walks through a neon-lit cyberpunk street at night...'
            : isGoogleModel ? 'A cinematic aerial push-in over a newsroom at night, warm light, ambient hum — single unbroken shot...'
            : isKlingProvider ? 'One continuous take: a young chef in a white apron plates a dish in a warm bistro kitchen, camera slowly pushing in...'
            : 'A cinematic aerial shot of a newsroom at night, warm lights glowing through glass windows...'
          }
          className={cn(
            'w-full rounded-xl border px-3 py-2.5 text-sm lg:rounded-lg',
            // Roughly half the panel. The settings below share this scroll
            // region, and a prompt allowed to fill it would push them off the
            // first screenful every time.
            //
            // `lg:` because the three-band panel this protects is desktop-only
            // (`hidden lg:flex`), and below that this form renders inside the
            // mobile CreationSheet, where the sheet's own `dvh`-based cap
            // governs. An unscoped `vh` would apply there too — and `100vh` on
            // a mobile browser measures the viewport with the URL bar
            // collapsed, i.e. taller than what is on screen (globals.css §
            // "Mobile shell utilities", which is the only place `dvh` lives).
            'lg:max-h-[45vh]',
            'bg-background text-foreground placeholder:text-muted-foreground/60',
            'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            'transition-colors',
            promptLength > maxPromptChars ? 'border-destructive' : 'border-input'
          )}
          maxLength={maxPromptChars + 100}
        />

        {/* Enhance prompt button — Seedance + Kling (Wan uses DashScope's native prompt_extend).
            Kling gets its own model-aware system prompt server-side: single-continuous-take
            rules for 3.0/Turbo/Omni, wardrobe/scene-only rules for Motion Control. */}
        {(isSeedance || isSeedance2Model || isKlingProvider) && prompt.trim().length > 0 && (() => {
          const mediaRefsBlockEnhance = mediaReferencesBlockEnhance(selectedModelId, s2References)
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
              {mediaRefsBlockEnhance && (
                <span className="text-[10px] text-muted-foreground/60">
                  Use @Video 1, @Audio 1 in your prompt
                </span>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleEnhancePrompt}
                disabled={isEnhancing || isSubmitting || mediaRefsBlockEnhance}
                className="gap-1 text-[10px] h-6 px-1.5 text-primary border-primary/30 hover:bg-primary/10 hover:text-primary disabled:opacity-40"
                title={mediaRefsBlockEnhance ? 'Enhance is not available when video or audio references are attached' : undefined}
              >
                {isEnhancing ? (
                  <>
                    <Spinner className="h-3 w-3" />
                    Enhancing...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3 w-3" />
                    {selectedModelId === 'seedance-2-5'
                      ? 'Enhance (Seedance 2.5)'
                      : isSeedance2Model ? 'Enhance (Seedance 2.0)' : isSeedance ? 'Enhance (1.5)' : 'Enhance'}
                  </>
                )}
              </Button>
            </div>
          )
        })()}
      </div>

      {/* ── Settings ── */}
      <div className="px-6 py-5 space-y-4">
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

        {/* R2V: reference images, plus one billed video reference for WAN 3.0. */}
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
            {selectedModelId === 'wan3.0-r2v' && (
              <div className="mt-3">
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border py-3 text-xs text-muted-foreground hover:border-primary/50">
                  {isUploadingR2vVideo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {isUploadingR2vVideo ? 'Uploading…' : r2vVideoUrl ? 'Replace reference video' : 'Add reference video (MP4/MOV, 1–15s)'}
                  <input
                    type="file"
                    accept="video/mp4,video/quicktime"
                    className="hidden"
                    disabled={isUploadingR2vVideo}
                    onChange={e => { const file = e.target.files?.[0]; if (file) handleR2vVideoUpload(file); e.target.value = '' }}
                  />
                </label>
                {r2vVideoUrl && (
                  <button type="button" className="mt-1 text-[10px] text-destructive" onClick={() => { setR2vVideoUrl(null); setR2vVideoDurationSec(null) }}>
                    Remove video{r2vVideoDurationSec ? ` (${r2vVideoDurationSec.toFixed(1)}s)` : ''}
                  </button>
                )}
                <p className="mt-1 text-[10px] text-muted-foreground/60">Input video seconds are billed. Unused reserved credits are refunded after completion.</p>
              </div>
            )}
          </div>
        )}

        {/* Gemini GENERATE: optional image attach — Omni infers the task from what you add */}
        {isGoogleModel && geminiMode === 'generate' && (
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

        {/* Gemini EDIT: upload a video to transform */}
        {isGoogleEdit && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">
              Video to edit <span className="text-destructive">*</span>
            </label>
            {geminiEditVideoUrl ? (
              <div className="relative overflow-hidden rounded-lg border border-border">
                <video
                  src={geminiEditVideoUrl}
                  className="max-h-48 w-full bg-black object-contain"
                  controls
                  muted
                  onLoadedMetadata={e => setGeminiEditDurationSec(Math.max(1, Math.min(10, Math.ceil(e.currentTarget.duration || 10))))}
                />
                <button
                  type="button"
                  onClick={() => { setGeminiEditVideoUrl(null); setGeminiEditDurationSec(null) }}
                  className="absolute right-1.5 top-1.5 rounded-full bg-background/80 p-1 hover:bg-background"
                >
                  <XIcon className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <label className={cn(
                'flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border py-6 text-xs text-muted-foreground transition-colors hover:border-primary/50',
                isUploadingEditVideo && 'pointer-events-none opacity-60'
              )}>
                {isUploadingEditVideo ? <Spinner className="h-4 w-4" /> : <Upload className="h-4 w-4" />}
                {isUploadingEditVideo ? 'Uploading…' : 'Upload a video (MP4/MOV, ≤50 MB)'}
                <input
                  type="file"
                  accept="video/mp4,video/quicktime"
                  className="hidden"
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleEditVideoUpload(f); e.target.value = '' }}
                />
              </label>
            )}
            <p className="mt-1.5 text-[10px] text-muted-foreground/60">Video editing isn&apos;t available to users in the EEA, Switzerland, or the UK.</p>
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

        {/* Kling 3.0 / Omni: optional first+last frame (capability-flag gated; Turbo has none) */}
        {klingSupportsFrames && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">
              Frame guides <span className="text-muted-foreground/50">(optional)</span>
            </label>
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
                  Pin the start and end of the motion. Last frame needs a first frame; aspect ratio follows the first frame.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Kling Omni: scene/style reference images (optional, registry-capped) */}
        {klingSupportsRefs && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">
              Reference images <span className="text-muted-foreground/50">(optional, up to {klingMaxRefs})</span>
            </label>
            <ImageDropZone
              urls={klingRefUrls}
              maxFiles={klingMaxRefs}
              isUploading={isUploadingKlingRef}
              onUpload={(files) => handleMultiFileUpload('kref', files)}
              onClear={(i) => setKlingRefUrls(prev => prev.filter((_, j) => j !== i))}
              maxSizeMB={maxFileSizeMB}
              helpText="Scene and style references — they guide the look without pinning frames."
            />
          </div>
        )}

        {/* Kling Motion Control: motion video + appearance image + orientation */}
        {klingMotion && (
          <>
            <div>
              <label className="text-xs text-muted-foreground mb-2 block">
                Motion video <span className="text-destructive">*</span>
              </label>
              {motionVideoUrl ? (
                <div className="relative overflow-hidden rounded-lg border border-border">
                  <video
                    src={motionVideoUrl}
                    className="w-full max-h-40 object-contain bg-black"
                    controls muted
                    onLoadedMetadata={e => {
                      const d = e.currentTarget.duration
                      setMotionVideoDurationSec(Number.isFinite(d) && d > 0 ? Math.round(d * 10) / 10 : null)
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => setMotionVideoUrl(null)}
                    className="absolute top-1.5 right-1.5 rounded-full bg-background/80 p-1 hover:bg-background"
                    aria-label="Remove motion video"
                  >
                    <XIcon className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <label className={cn(
                  'flex items-center justify-center gap-2 rounded-lg border border-dashed border-border px-3 py-6 text-xs text-muted-foreground cursor-pointer hover:border-primary/50 transition-colors',
                  isUploadingMotionVideo && 'opacity-60 pointer-events-none'
                )}>
                  {isUploadingMotionVideo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {isUploadingMotionVideo ? 'Uploading…' : 'Upload motion video (MP4/MOV, ≤50MB, 3s+)'}
                  <input
                    type="file" accept="video/mp4,video/quicktime" className="hidden"
                    onChange={e => { const f = e.target.files?.[0]; if (f) handleMotionVideoUpload(f); e.target.value = '' }}
                  />
                </label>
              )}
              <p className="mt-1.5 text-[10px] text-muted-foreground/60 leading-snug">
                One person, continuous single take, no cuts or camera moves. Smooth motion works best — the model extracts the usable motion, so the output can be shorter than the upload.
              </p>
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-2 block">
                Appearance image <span className="text-destructive">*</span>
              </label>
              <div className="flex items-start gap-3">
                <FrameUploadSlot
                  label="Character"
                  url={motionImageUrl}
                  isUploading={isUploadingMotionImage}
                  onUpload={(file) => handleFrameUpload('mimg', file)}
                  onClear={() => setMotionImageUrl(null)}
                />
                <div className="flex-1 min-w-0">
                  <p className="text-[11px] text-muted-foreground leading-snug">
                    The character to drive. Upper body or full body clearly visible, unobstructed; proportions should match the motion video.
                  </p>
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-2 block">Character orientation</label>
              <div className="flex gap-1.5">
                {(modelOptions.characterOrientation?.choices ?? ['video', 'image']).map(choice => (
                  <button key={choice} type="button"
                    onClick={() => handleOptionChange('characterOrientation', choice)}
                    className={cn(
                      'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                      (options.characterOrientation ?? 'video') === choice
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border bg-background text-muted-foreground hover:border-primary/50'
                    )}>
                    {choice === 'video' ? 'Follow video (≤30s)' : 'Follow image (≤10s)'}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[10px] text-muted-foreground/60">
                Credits are held for the cap ({klingMotionCapSeconds(options.characterOrientation ?? 'video')}s) and refunded to the actual output length.
              </p>
            </div>
          </>
        )}

        {/* Aspect ratio (icon-grid for Seedance, pill-group for Wan T2V) */}
        {hasRatio && (lockedRatio ? (
          <div className="flex items-center justify-between">
            <div>
              <label className="text-xs text-muted-foreground">Aspect ratio</label>
              <p className="text-[10px] text-muted-foreground/60">
                {requestHasFirstFrame(s2References) ? 'Follows the first frame' : 'Follows the uploaded frame'}
              </p>
            </div>
            <span className="text-xs font-medium text-foreground capitalize">{lockedRatio}</span>
          </div>
        ) : (
          <RatioSelector
            option={modelOptions.ratio}
            value={String(options.ratio ?? modelOptions.ratio.default)}
            onChange={(v) => handleOptionChange('ratio', v)}
          />
        ))}

        {/* Duration — Omni decides its own length (~10s), so show it as info, not a slider */}
        {hasDuration && isGoogleModel && (
          <div className="flex items-center justify-between">
            <label className="text-xs text-muted-foreground">Duration</label>
            <span className="text-xs text-muted-foreground">~10s (set by the model)</span>
          </div>
        )}
        {/* Motion Control: length follows the motion video — info row, not a slider */}
        {hasDuration && klingMotion && (
          <div className="flex items-center justify-between">
            <label className="text-xs text-muted-foreground">Duration</label>
            <span className="text-xs text-muted-foreground">follows your motion video</span>
          </div>
        )}
        {hasDuration && !isGoogleModel && !klingMotion && (
          <DurationSlider
            option={modelOptions.duration}
            value={durationSec}
            onChange={(v) => handleOptionChange('duration', v)}
          />
        )}

        <div className="rounded-xl border border-border bg-card px-3">
          <button
            type="button"
            aria-expanded={showAdvanced}
            aria-controls="video-advanced-settings"
            onClick={() => setShowAdvanced(previous => !previous)}
            className="flex w-full items-center gap-1.5 py-3 text-sm font-medium text-foreground transition-colors hover:text-primary"
          >
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', showAdvanced && 'rotate-180')} aria-hidden="true" />
            Advanced settings
            {audioUrl && <Music className="ml-auto h-3 w-3 text-primary" aria-label="Custom audio attached" />}
          </button>

          {showAdvanced && (
            <div id="video-advanced-settings" className="space-y-4 border-t border-border pb-4 pt-4">
              {isGoogleModel && (
                <div className="flex items-center gap-2">
                  <Volume2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className="text-xs text-muted-foreground">Audio generated automatically</span>
                </div>
              )}

              {hasGenerateAudio && (
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Volume2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    <span className="text-xs text-muted-foreground">Output sound</span>
                  </div>
                  <ToggleSwitch
                    checked={Boolean(options.generateAudio)}
                    onChange={(value) => handleOptionChange('generateAudio', value)}
                    label="Output sound"
                  />
                </div>
              )}

              {hasPromptExtend && (
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-xs text-muted-foreground">Prompt Extend</span>
                    <p className="text-[10px] text-muted-foreground/60">DashScope expands your prompt automatically</p>
                  </div>
                  <ToggleSwitch
                    checked={Boolean(options.promptExtend)}
                    onChange={(value) => handleOptionChange('promptExtend', value)}
                    label="Prompt Extend"
                  />
                </div>
              )}

              {hasResolution && (
                <ResolutionPills
                  option={modelOptions.resolution}
                  value={resolution}
                  onChange={(value) => handleOptionChange('resolution', value)}
                />
              )}

              {hasVariableQuantity && (
                <QuantityPills
                  option={modelOptions.quantity}
                  value={quantity}
                  onChange={(value) => handleOptionChange('quantity', value)}
                />
              )}

              {!isSeedance2Model && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label htmlFor="negative-prompt" className="text-xs text-muted-foreground">Negative prompt</label>
                    {negativePrompt.length > 0 && (
                      <span className={cn(
                        'text-[10px] tabular-nums',
                        negativePrompt.length > maxNegativeChars ? 'font-medium text-destructive' : 'text-muted-foreground',
                      )}>
                        {negativePrompt.length} / {maxNegativeChars}
                      </span>
                    )}
                  </div>
                  <GrowingTextarea
                    id="negative-prompt"
                    minRows={2}
                    maxRows={8}
                    expandLabel="Edit negative prompt"
                    wrapperClassName="w-full"
                    value={negativePrompt}
                    onChange={event => setNegativePrompt(event.target.value)}
                    placeholder="blurry, low quality, watermark..."
                    className={cn(
                      'w-full rounded-lg border px-3 py-2 text-sm',
                      'bg-background text-foreground placeholder:text-muted-foreground',
                      'focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary',
                      'transition-colors',
                      negativePrompt.length > maxNegativeChars ? 'border-destructive' : 'border-input',
                    )}
                    maxLength={maxNegativeChars + 100}
                  />
                </div>
              )}

              {supportsAudio && (
                <div>
                  <label className="mb-1.5 block text-xs text-muted-foreground">Custom audio track</label>
                  <p className="mb-2 text-[10px] text-muted-foreground/60">WAV or MP3, max 15 MB. Replaces AI-generated audio.</p>

                  {audioUrl ? (
                    <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2">
                      <Music className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                      <span className="flex-1 truncate text-xs text-foreground">{audioFileName}</span>
                      <button
                        type="button"
                        aria-label="Remove custom audio"
                        onClick={() => { setAudioUrl(null); setAudioFileName(null) }}
                        className="text-muted-foreground transition-colors hover:text-destructive"
                      >
                        <XIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : isUploadingAudio ? (
                    <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-3">
                      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                      <span className="text-xs text-muted-foreground">Uploading audio...</span>
                    </div>
                  ) : (
                    <label className="flex cursor-pointer flex-col items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-3 transition-colors hover:border-primary/50 hover:bg-muted/30">
                      <Upload className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <span className="text-xs text-muted-foreground">Drop audio file or click to browse</span>
                      <input
                        type="file"
                        accept="audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav"
                        className="hidden"
                        onChange={(event) => {
                          const file = event.target.files?.[0]
                          if (file) handleAudioUpload(file)
                          event.target.value = ''
                        }}
                      />
                    </label>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      </div>
      {/* ── end of the scroll region ── */}

      {/* ── Pinned generate button ── */}
      <div className="px-6 py-4 lg:border-t lg:border-border">
        {/* Credit cost breakdown */}
        {promptLength > 0 && (
          <div className="mb-3 rounded-lg bg-muted/50 px-3 py-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {durationSec}s × {resolution}{hasSeedanceVideoInput || hasWan3VideoInput ? ' + video reference hold' : ''}{quantity > 1 ? ` × ${quantity}` : ''}
              </span>
              <span className="font-semibold text-foreground">
                {selectedModelId === 'seedance-2-5' ? 'Estimated ' : ''}{totalCreditCost} credit{totalCreditCost !== 1 ? 's' : ''}
              </span>
            </div>
            {isDashScopeModel && (
              <p className="text-[10px] text-muted-foreground/70 mt-0.5">
                DashScope models use more credits than Seedance
              </p>
            )}
            {selectedModelId === 'seedance-2-5' && (
              <p className="text-[10px] text-muted-foreground/70 mt-0.5">
                Final credits use provider token usage; a reference video selects the video-input rate.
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
            isImportingReference ||
            promptLength === 0 ||
            promptLength > maxPromptChars ||
            negativePrompt.length > maxNegativeChars ||
            isUploadingFirst ||
            isUploadingLast ||
            isUploadingI2v ||
            isUploadingR2v ||
            isUploadingR2vVideo ||
            isUploadingAudio ||
            isUploadingGemini ||
            isUploadingEditVideo ||
            (isGoogleEdit && !geminiEditVideoUrl) ||
            (isI2V && !i2vImageUrl) ||
            (isR2V && r2vImageUrls.length === 0 && !r2vVideoUrl) ||
            availableSlots === 0
          }
          className="w-full gap-1.5 rounded-xl lg:rounded-sm"
        >
          {isSubmitting ? (
            <>
              <Spinner className="h-4 w-4" />
              {isGoogleModel ? 'Generating (~30s)…' : 'Generating...'}
            </>
          ) : (
            <>
              <Zap className="h-4 w-4" aria-hidden="true" />
              Generate {quantity} {quantity === 1 ? 'video' : 'videos'} · {totalCreditCost} {totalCreditCost === 1 ? 'credit' : 'credits'}
            </>
          )}
        </Button>
      </div>
    </form>
  )
})

VideoGeneratorForm.displayName = 'VideoGeneratorForm'
