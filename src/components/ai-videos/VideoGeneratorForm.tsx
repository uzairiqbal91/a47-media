'use client'

import { useState, useEffect, useRef, useCallback, useMemo, forwardRef, useImperativeHandle } from 'react'
import { toast } from 'sonner'
import { Sparkles, Zap, X as XIcon, Volume2, Music, ChevronDown, Upload, Loader2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { GrowingTextarea } from '@/components/ui/growing-textarea'
import { cn } from '@/lib/utils'
import { AI_VIDEO_MODELS, DEFAULT_VIDEO_MODEL_ID, GENERATION_MODE_TOGGLE_LABELS, getDefaultOptions, calculateVideoCreditCost, generationModeOptions, getModelDurationBounds, getVideoModelSelection, isHiddenVideoModel, isSeedance2, isVideoGenerationMode, klingMotionCapSeconds, seedanceReferenceLimits, seedanceReferenceVideoHoldSeconds, seedance25MeasuredClipHold, WAN3_REFERENCE_VIDEO_HOLD_SECONDS, HAPPYHORSE_R2V_MAX_REFERENCE_IMAGES, HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_MB, HIDDEN_VIDEO_MODEL_UNAVAILABLE, type ModelId, lockedRatioForReferences, lastFrameWithoutFirst, SEEDANCE_LAST_FRAME_NEEDS_FIRST_MESSAGE } from '@/lib/ai/ai-video-models'
import { ModelTabSelector } from './ModelTabSelector'
import { ReferenceUploadZone, type UploadedReference, type Seedance2Mode } from './ReferenceUploadZone'
import { completeReferenceImageUpload, uploadVideoReferenceFile } from './VideoReferenceUploader'
import type { SubmitFormData } from './AiVideoStudio'
import type { SubmitResult } from '@/lib/dashboard/submit-result'
import {
  MAX_FILE_SIZE_MB_BYTEPLUS,
  MAX_FILE_SIZE_MB_SEEDANCE,
  MAX_FILE_SIZE_MB_DASHSCOPE,
  MAX_FILE_SIZE_MB_WAN,
  validateImageDimensions,
} from './video-form/image-constants'
import { FrameUploadSlot } from './video-form/FrameUploadSlot'
import { ImageDropZone } from './video-form/ImageDropZone'
import { GenjutsuStyleGrid } from './GenjutsuStyleGrid'
import { GENJUTSU_RESTYLE_STYLES } from '@/lib/ai/genjutsu-restyle-styles'
import {
  genjutsuBillableSeconds,
  genjutsuClipTooLong,
  genjutsuClipTooLongMessage,
  genjutsuCreditCost,
  genjutsuImageBounds,
  genjutsuMaxSourceSeconds,
  genjutsuRateCopy,
  genjutsuToolOf,
} from '@/lib/ai/genjutsu-rules'
import { ToggleSwitch } from './video-form/ToggleSwitch'
import { CameraMoveControl, type CameraMode } from './video-form/CameraMoveControl'
import { NewDirectionCameraControl } from './video-form/NewDirectionCameraControl'
import { NewDirectionPictureSlot } from './video-form/NewDirectionPictureSlot'
import { NewDirectionVideoSlot } from './video-form/NewDirectionVideoSlot'
import { GenerateButton } from '@/components/creation/generate-button'
import { UsageCostHint } from '@/components/usage/UsageCostHint'
import { SliderRow } from '@/components/creation/slider-row'
import { RatioSelector, DurationSlider, ResolutionPills, QuantityPills } from './video-form/OptionControls'
import {
  applyCameraAssets,
  applyCameraPhrase,
  cameraAssetsFromSeedanceRefs,
  cameraPhrase,
  stripCameraPhrase,
  type CameraAsset,
} from '@/lib/ai/seedance-prompt-kit'
import { WanI2vInputSection, type WanInputUploads } from './video-form/WanI2vInputSection'
import { WanR2vInputSection } from './video-form/WanR2vInputSection'
import { getWanR2vDurationBounds, parseWan27Media, type WanI2vMedia, type WanR2vMedia } from '@/lib/ai/wan-video-inputs'
import { calculateSeedance25ReservationCredits, seedance25BillableResolution } from '@/lib/ai/seedance-2-5-pricing'
import { formatUsageDollars, VIDEO_ENHANCE_HOLD_CENTS } from '@/lib/usage/prices'
import { classifySeedance25InputTier } from '@/lib/ai/ai-video-providers'

/** ENG-1142: Enhance holds a ceiling and keeps only its exact cost. */
const ENHANCE_COST_LABEL = `up to ${formatUsageDollars(VIDEO_ENHANCE_HOLD_CENTS)}`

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
  onAutoSelect?: () => void
  /** Creator New Direction (Video V01–V05): the A47 look. Default false = today's form, unchanged. */
  newDirection?: boolean
}

/** What a template may set (V03 "Use template"). Only the prompt today: no catalog template carries settings. */
export interface VideoTemplateFill {
  prompt: string
  model?: string
  options?: Record<string, unknown>
}

/** The panel as it was before a template filled it, for the Applied banner's Undo (V04). */
export interface VideoFormSnapshot {
  prompt: string
  model: ModelId
  options: Record<string, unknown>
  cameraMode: CameraMode
  cameraMoveKey: string | null
  /**
   * Generate rewrites the prompt from the Camera control when this is true.
   * Undo must restore it, or a pick made after the template is sent on the next Generate.
   */
  cameraTouched: boolean
}

export interface VideoGeneratorFormHandle {
  focusPrompt: () => void
  /** Fills the panel from a template without generating. Returns what to restore on Undo. */
  applyTemplate: (template: VideoTemplateFill) => VideoFormSnapshot
  /** Undo for applyTemplate. Uploads are never touched by either. */
  restoreSnapshot: (snapshot: VideoFormSnapshot) => void
}

export async function uploadHappyHorseReferenceImage(file: File): Promise<string> {
  if (file.size > HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_MB * 1024 * 1024) {
    throw new Error(`Image must be ${HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_MB} MB or smaller`)
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Image must be JPEG, PNG, or WebP')
  }
  const signRes = await fetch('/api/v1/ai-videos/upload-frame', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'happyhorse-1.1-r2v',
      fileSize: file.size,
      contentType: file.type,
    }),
  })
  if (!signRes.ok) {
    const data = await signRes.json().catch(() => ({})) as { error?: string }
    throw new Error(data.error || 'Failed to start image upload')
  }
  const { signedUrl, publicUrl } = await signRes.json() as { signedUrl: string; publicUrl: string }
  const uploadRes = await fetch(signedUrl, {
    method: 'PUT',
    headers: { 'Content-Type': file.type },
    body: file,
  })
  if (!uploadRes.ok) throw new Error('Direct image upload failed')
  return completeReferenceImageUpload(publicUrl, 'happyhorse-1.1-r2v')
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

/** Uploads the camera rewrite should name, in Seedance content[] order. */
export function collectCameraAssets(input: {
  seedance2: boolean
  references: Array<{ type: string; role: string }>
  firstFrameUrl: string | null
  lastFrameUrl: string | null
  i2vImageUrl: string | null
  wanI2vHasFirst: boolean
  wanI2vHasLast: boolean
  useWanI2vMedia: boolean
  legacyReferenceImageUrl: string | null
  klingRefCount: number
}): CameraAsset[] {
  if (input.seedance2) return cameraAssetsFromSeedanceRefs(input.references)
  const assets: CameraAsset[] = []
  if (input.useWanI2vMedia) {
    if (input.wanI2vHasFirst) assets.push({ kind: 'Image', purpose: 'first_frame' })
    if (input.wanI2vHasLast) assets.push({ kind: 'Image', purpose: 'last_frame' })
  } else {
    if (input.firstFrameUrl) assets.push({ kind: 'Image', purpose: 'first_frame' })
    if (input.lastFrameUrl) assets.push({ kind: 'Image', purpose: 'last_frame' })
    if (input.i2vImageUrl) assets.push({ kind: 'Image', purpose: 'first_frame' })
  }
  if (input.legacyReferenceImageUrl) assets.push({ kind: 'Image', purpose: 'reference_image' })
  for (let i = 0; i < input.klingRefCount; i += 1) {
    assets.push({ kind: 'Image', purpose: 'reference_image' })
  }
  return assets
}

/** Submit-path camera rewrite. Force a Camera: shot only after the user touches the control. */
export function resolveSubmitCameraPrompt(input: {
  prompt: string
  showCameraControl: boolean
  cameraTouched: boolean
  cameraLine?: string
  cameraAssets: readonly CameraAsset[]
  refTokens: boolean
}): string {
  if (!input.showCameraControl) return input.prompt
  if (input.cameraTouched && input.cameraLine) {
    return applyCameraPhrase(input.prompt, input.cameraLine, input.cameraAssets, { refTokens: input.refTokens })
  }
  if (input.cameraAssets.length === 0) return input.prompt
  return applyCameraAssets(input.prompt, input.cameraAssets, { refTokens: input.refTokens })
}

function hasWanI2vVisualAnchor(media: WanI2vMedia[]): boolean {
  return media.some(item => item.type === 'first_frame' || item.type === 'first_clip')
}

// Text and one photo share one slot on Fish's panel. Wan and HappyHorse still
// store those as two model ids; the slot switches them. Reference, edit, and
// Motion stay on their own controls.
const PICTURE_I2V_MODEL: Partial<Record<ModelId, ModelId>> = {
  'wan3.0-t2v': 'wan3.0-i2v',
  'wan3.0-i2v': 'wan3.0-i2v',
  'happyhorse-1.1-t2v': 'happyhorse-1.1-i2v',
  'happyhorse-1.1-i2v': 'happyhorse-1.1-i2v',
}
const PICTURE_T2V_MODEL: Partial<Record<ModelId, ModelId>> = {
  'wan3.0-t2v': 'wan3.0-t2v',
  'wan3.0-i2v': 'wan3.0-t2v',
  'happyhorse-1.1-t2v': 'happyhorse-1.1-t2v',
  'happyhorse-1.1-i2v': 'happyhorse-1.1-t2v',
}

// ── Main Component ───────────────────────────────────────────

export const VideoGeneratorForm = forwardRef<VideoGeneratorFormHandle, VideoGeneratorFormProps>(
function VideoGeneratorForm({ onSubmit, isSubmitting, isImportingReference = false, prefillData, availableSlots, onAutoSelect, newDirection = false }, ref) {
  const [selectedModelId, setSelectedModelId] = useState<ModelId>(DEFAULT_VIDEO_MODEL_ID)
  const [prompt, setPrompt] = useState('')
  const [cameraMode, setCameraMode] = useState<CameraMode>('static')
  const [cameraMoveKey, setCameraMoveKey] = useState<string | null>(null)
  const [negativePrompt, setNegativePrompt] = useState('')
  const [options, setOptions] = useState<Record<string, unknown>>(getDefaultOptions(DEFAULT_VIDEO_MODEL_ID))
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
  const [pictureName, setPictureName] = useState<string | null>(null)

  // Hidden Wan 2.7 retries still submit and restore the canonical typed media contract.
  const [wanI2vMedia, setWanI2vMedia] = useState<WanI2vMedia[]>([])
  const [wanR2vMedia, setWanR2vMedia] = useState<WanR2vMedia[]>([])
  const [wanUploadCount, setWanUploadCount] = useState(0)
  const isUploadingWanMedia = wanUploadCount > 0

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

  const [genjutsuVideoUrl, setGenjutsuVideoUrl] = useState<string | null>(null)
  const [genjutsuVideoDurationSec, setGenjutsuVideoDurationSec] = useState<number | null>(null)
  const [genjutsuImageUrls, setGenjutsuImageUrls] = useState<string[]>([])
  const [genjutsuPresetId, setGenjutsuPresetId] = useState(GENJUTSU_RESTYLE_STYLES[0].id)
  const [isUploadingGenjutsuVideo, setIsUploadingGenjutsuVideo] = useState(false)
  const [isUploadingGenjutsuImages, setIsUploadingGenjutsuImages] = useState(false)

  // Audio upload (T2V + I2V)
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [audioFileName, setAudioFileName] = useState<string | null>(null)
  const [isUploadingAudio, setIsUploadingAudio] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useImperativeHandle(ref, () => ({
    focusPrompt: () => textareaRef.current?.focus(),
    applyTemplate: (template) => {
      const snapshot: VideoFormSnapshot = {
        prompt,
        model: selectedModelId,
        options: { ...options },
        cameraMode,
        cameraMoveKey,
        cameraTouched: cameraTouchedRef.current,
      }
      if (template.model && template.model in AI_VIDEO_MODELS) handleModelChange(template.model as ModelId)
      if (template.options) setOptions(previous => ({ ...previous, ...template.options }))
      // Keep the Camera sentence the panel owns: the template replaces the words, not the camera pick.
      const cameraKey = cameraMode === 'static' ? 'static' : cameraMoveKey
      const phrase = cameraTouchedRef.current && cameraKey ? cameraPhrase(cameraKey) ?? null : null
      setPrompt(phrase ? rewriteCameraPrompt(template.prompt, phrase) : template.prompt)
      setOriginalPrompt(null)
      setLastEnhanced(null)
      return snapshot
    },
    restoreSnapshot: (snapshot) => {
      // Set this before the camera state, so the prompt-rewrite effect does not
      // put a later pick back into the restored prompt.
      cameraTouchedRef.current = snapshot.cameraTouched
      if (snapshot.model !== selectedModelId) handleModelChange(snapshot.model)
      setOptions(snapshot.options)
      setCameraMode(snapshot.cameraMode)
      setCameraMoveKey(snapshot.cameraMoveKey)
      setPrompt(snapshot.prompt)
      setOriginalPrompt(null)
      setLastEnhanced(null)
    },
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
  const hiddenSelectedModel = isHiddenVideoModel(selectedModelId)
  const isSeedance2Model = isSeedance2(selectedModelId)
  const isMinimaxH3 = modelConfig.provider === 'minimax'
  const minimaxH3Kind = isMinimaxH3 && 'minimaxH3' in modelConfig ? modelConfig.minimaxH3 : undefined
  const minimaxH3Modes: readonly Seedance2Mode[] | undefined = minimaxH3Kind === 'reference'
    ? ['reference']
    : minimaxH3Kind === 'frames' ? ['none', 'first_last_frame'] : undefined
  const usesReferenceZone = isSeedance2Model || isMinimaxH3
  const lockedRatio = lockedRatioForRequest(selectedModelId, s2References)
  const isI2V = 'requiresImage' in modelConfig && modelConfig.requiresImage === true
  const hasStartFrame = isI2V || s2References.some(reference => reference.role === 'first_frame') || Boolean(firstFrameUrl)
  const isR2V = 'requiresReferences' in modelConfig && modelConfig.requiresReferences === true
  const isHappyHorseR2V = selectedModelId === 'happyhorse-1.1-r2v'
  const r2vMaxReferences = isHappyHorseR2V ? HAPPYHORSE_R2V_MAX_REFERENCE_IMAGES : 5
  const supportsAudio = 'supportsAudio' in modelConfig && modelConfig.supportsAudio === true
  const hasWan27InputContract = 'wan27InputContract' in modelConfig && modelConfig.wan27InputContract === true
  // Kling capability flags (R12: config-driven, never model-ID comparisons). Provider-scoped
  // because seedance-2-0 also declares supportsFirstLastFrame but renders its own zone.
  const isKlingProvider = modelConfig.provider === 'kling'
  const klingSupportsFrames = isKlingProvider && 'supportsFirstLastFrame' in modelConfig && modelConfig.supportsFirstLastFrame === true
  const klingSupportsRefs = isKlingProvider && 'supportsReferenceImages' in modelConfig && modelConfig.supportsReferenceImages === true
  const klingMaxRefs = klingSupportsRefs && 'maxReferenceImages' in modelConfig && typeof modelConfig.maxReferenceImages === 'number'
    ? modelConfig.maxReferenceImages : 0
  const klingMotion = isKlingProvider && 'motionControl' in modelConfig && modelConfig.motionControl === true
  const genjutsuTool = genjutsuToolOf(selectedModelId)
  const isGenjutsu = genjutsuTool != null
  const genjutsuPictures = genjutsuTool ? genjutsuImageBounds(genjutsuTool) : { min: 0, max: 0 }

  const clearModelSpecificInputs = useCallback(() => {
    setFirstFrameUrl(null)
    setLastFrameUrl(null)
    setI2vImageUrl(null)
    setWanI2vMedia([])
    setWanR2vMedia([])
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
    setGenjutsuVideoUrl(null)
    setGenjutsuVideoDurationSec(null)
    setGenjutsuImageUrls([])
    setGenjutsuPresetId(GENJUTSU_RESTYLE_STYLES[0].id)
    setAudioUrl(null)
    setAudioFileName(null)
    setLegacyReferenceImageUrl(null)
    setPictureName(null)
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
        const storedNote = prefillData.prompt === '.' && prefillData.model && genjutsuToolOf(prefillData.model)
          ? ''
          : prefillData.prompt
        setPrompt(storedNote)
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
      // Motion Control inputs (Kling / Genjutsu / etc.)
      const motionVid = (typeof prefillData.options?.motionVideoUrl === 'string' ? prefillData.options.motionVideoUrl : null)
        || (typeof prefillData.options?.videoUrl === 'string' ? prefillData.options.videoUrl : null)
      if (motionVid) setMotionVideoUrl(motionVid)

      const motionImg = (typeof prefillData.options?.motionImageUrl === 'string' ? prefillData.options.motionImageUrl : null)
        || (typeof prefillData.options?.imageUrl === 'string' ? prefillData.options.imageUrl : null)
        || (Array.isArray(prefillData.options?.imageUrls) && typeof prefillData.options.imageUrls[0] === 'string' ? prefillData.options.imageUrls[0] : null)
      if (motionImg) setMotionImageUrl(motionImg)
      if (typeof prefillData.options?.motionVideoDurationSec === 'number') setMotionVideoDurationSec(prefillData.options.motionVideoDurationSec)
      const genjutsuVideo = (typeof prefillData.options?.videoUrl === 'string' ? prefillData.options.videoUrl : null)
        || (typeof prefillData.options?.sourceVideoUrl === 'string' ? prefillData.options.sourceVideoUrl : null)
      if (genjutsuVideo) setGenjutsuVideoUrl(genjutsuVideo)
      const genjutsuDuration = (typeof prefillData.options?.sourceDurationSec === 'number' ? prefillData.options.sourceDurationSec : typeof prefillData.options?.duration === 'number' ? prefillData.options.duration : typeof prefillData.options?.prefillDuration === 'number' ? prefillData.options.prefillDuration : null)
      if (genjutsuDuration != null) setGenjutsuVideoDurationSec(genjutsuDuration)
      if (Array.isArray(prefillData.options?.imageUrls)) {
        setGenjutsuImageUrls((prefillData.options.imageUrls as unknown[]).filter((url): url is string => typeof url === 'string'))
      } else if (Array.isArray(prefillData.options?.referenceImageUrls)) {
        setGenjutsuImageUrls((prefillData.options.referenceImageUrls as unknown[]).filter((url): url is string => typeof url === 'string'))
      } else if (typeof prefillData.options?.referenceImageUrl === 'string') {
        setGenjutsuImageUrls([prefillData.options.referenceImageUrl])
      }
      if (typeof prefillData.options?.presetId === 'string') setGenjutsuPresetId(prefillData.options.presetId)
      const prefillModel = prefillData.model && prefillData.model in AI_VIDEO_MODELS
        ? AI_VIDEO_MODELS[prefillData.model as ModelId]
        : undefined
      const prefillUsesWan27Contract = Boolean(prefillModel && 'wan27InputContract' in prefillModel && prefillModel.wan27InputContract)
      if (prefillUsesWan27Contract && Array.isArray(prefillData.options?.media)) {
        const kind = prefillModel && 'requiresImage' in prefillModel && prefillModel.requiresImage ? 'i2v' : 'r2v'
        const parsed = parseWan27Media(kind, prefillData.options.media)
        if (parsed.ok) {
          if (kind === 'i2v') setWanI2vMedia(parsed.media as WanI2vMedia[])
          else setWanR2vMedia(parsed.media as WanR2vMedia[])
        }
      }
      // Legacy Wan I2V rows only stored imgUrl. Restore it as a first frame, never as an
      // anonymous URL, so the visible typed section can submit the same semantic role.
      if (prefillUsesWan27Contract && prefillModel && 'requiresImage' in prefillModel && prefillModel.requiresImage && typeof prefillData.options?.imgUrl === 'string') {
        setWanI2vMedia([{ type: 'first_frame', url: prefillData.options.imgUrl, name: 'image (retry)' }])
      } else if (prefillData.options?.imgUrl) {
        setI2vImageUrl(prefillData.options.imgUrl as string)
      }
      // Hidden Wan 3.0 R2V continues to use its legacy state and controls unchanged.
      if (!prefillUsesWan27Contract && Array.isArray(prefillData.options?.media)) {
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
  const showPictureSlot = newDirection && (
    (selectedModelId === 'gemini-omni-flash' && geminiMode === 'generate' && geminiImageUrls.length <= 1)
    || selectedModelId === 'kling-3-0-turbo'
    || (selectedModelId === 'kling-3-0' && !lastFrameUrl)
    || PICTURE_I2V_MODEL[selectedModelId] !== undefined
  )
  const pictureUrl = selectedModelId === 'gemini-omni-flash'
    ? geminiImageUrls[0] ?? null
    : selectedModelId === 'kling-3-0' || selectedModelId === 'kling-3-0-turbo'
      ? firstFrameUrl
      : i2vImageUrl
  const pictureLabel = pictureName
    ?? (pictureUrl ? pictureUrl.split('/').pop()?.split('?')[0] || 'Photo' : null)
  const showCameraControl = !isGoogleEdit && !isGenjutsu && !(klingMotion && (options.characterOrientation ?? 'video') === 'video')
  const cameraAssets = useMemo(
    () => collectCameraAssets({
      seedance2: isSeedance2Model,
      references: s2References,
      firstFrameUrl,
      lastFrameUrl,
      i2vImageUrl,
      wanI2vHasFirst: hasWanI2vVisualAnchor(wanI2vMedia),
      wanI2vHasLast: wanI2vMedia.some(item => item.type === 'last_frame'),
      useWanI2vMedia: isI2V && hasWan27InputContract,
      legacyReferenceImageUrl,
      klingRefCount: klingRefUrls.length,
    }),
    [
      isSeedance2Model, s2References, firstFrameUrl, lastFrameUrl, i2vImageUrl,
      wanI2vMedia, isI2V, hasWan27InputContract, legacyReferenceImageUrl, klingRefUrls.length,
    ],
  )
  const cameraRefTokens = isSeedance2Model
  const cameraTouchedRef = useRef(false)
  const rewriteCameraPrompt = useCallback((current: string, phrase: string | null) => {
    if (!phrase) return applyCameraAssets(stripCameraPhrase(current), cameraAssets, { refTokens: cameraRefTokens })
    return applyCameraPhrase(current, phrase, cameraAssets, { refTokens: cameraRefTokens })
  }, [cameraAssets, cameraRefTokens])

  useEffect(() => {
    if (!showCameraControl || !cameraTouchedRef.current) return
    const cameraKey = cameraMode === 'static' ? 'static' : cameraMoveKey
    const phrase = cameraKey ? cameraPhrase(cameraKey) ?? null : null
    setPrompt(current => rewriteCameraPrompt(current, phrase))
  }, [showCameraControl, cameraMode, cameraMoveKey, rewriteCameraPrompt])
  const maxFileSizeMB = isHappyHorseR2V
    ? HAPPYHORSE_R2V_MAX_REFERENCE_IMAGE_MB
    : hasWan27InputContract ? MAX_FILE_SIZE_MB_WAN
      : isDashScopeModel ? MAX_FILE_SIZE_MB_DASHSCOPE
      : (isSeedance || isSeedance2Model) ? MAX_FILE_SIZE_MB_SEEDANCE
      : MAX_FILE_SIZE_MB_BYTEPLUS

  // Wan 3.0 R2V: DashScope caps reference video + output at 30s, so a reference clip
  // shortens the slider by its own length (the submit route enforces the same sum).
  const wanR2vDurationBounds = hasWan27InputContract && isR2V
    ? getWanR2vDurationBounds(wanR2vMedia)
    : selectedModelId === 'wan3.0-r2v' && r2vVideoUrl && r2vVideoDurationSec
      ? { min: 2, max: Math.max(2, Math.floor(30 - r2vVideoDurationSec)) }
      : undefined

  useEffect(() => {
    if (!wanR2vDurationBounds || Number(options.duration ?? 5) <= wanR2vDurationBounds.max) return
    toast.info(`Reference video added: duration was reduced to ${wanR2vDurationBounds.max} seconds.`)
    setOptions(current => ({ ...current, duration: wanR2vDurationBounds.max }))
  }, [options.duration, wanR2vDurationBounds])

  // ENG-1729: Fish's panel has no mode switch, so an empty Wan 3.0 Reference form (clip and
  // reference images all removed, or the clip upload failed) goes back to a prompt video.
  const wan3ReferenceEmpty = newDirection && selectedModelId === 'wan3.0-r2v'
    && !isUploadingR2v && !isUploadingR2vVideo && !r2vVideoUrl && r2vImageUrls.length === 0
  useEffect(() => {
    if (wan3ReferenceEmpty) handleModelChange('wan3.0-t2v')
  })

  // Multi-file upload handler for ImageDropZone (I2V + R2V + Kling refs)
  async function handleMultiFileUpload(slot: 'i2v' | 'r2v' | 'gimg' | 'kref' | 'gpic', files: File[]) {
    for (const file of files) {
      await handleFrameUpload(slot, file)
    }
  }

  async function handleFrameUpload(slot: 'first' | 'last' | 'i2v' | 'r2v' | 'gimg' | 'kref' | 'mimg' | 'gpic', file: File) {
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
      : slot === 'gpic' ? setIsUploadingGenjutsuImages
      : setIsUploadingR2v
    setUploading(true)
    try {
      let url: string
      if (slot === 'r2v' && isHappyHorseR2V) {
        try {
          url = await uploadHappyHorseReferenceImage(file)
        } catch (error) {
          toast.error(error instanceof Error ? error.message : 'Failed to upload image')
          return
        }
      } else if (isSeedance || isSeedance2Model) {
        try {
          url = (await uploadVideoReferenceFile(file, 'image')).url
        } catch (error) {
          toast.error(error instanceof Error ? error.message : 'Failed to upload image')
          return
        }
      } else {
        const formData = new FormData()
        formData.append('file', file)
        const res = await fetch('/api/v1/ai-videos/upload-frame', { method: 'POST', body: formData })
        if (!res.ok) {
          if (res.status === 413) {
            toast.error(`Image too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Maximum is 4MB. Resize or compress the image.`)
            return
          }
          const { error } = await res.json().catch(() => ({ error: 'Upload failed' }))
          toast.error(error ?? 'Failed to upload image')
          return
        }
        const data = await res.json() as { url: string }
        url = data.url
      }
      if (slot === 'first') setFirstFrameUrl(url)
      else if (slot === 'last') setLastFrameUrl(url)
      else if (slot === 'i2v') setI2vImageUrl(url)
      else if (slot === 'r2v') setR2vImageUrls(prev => [...prev, url])
      else if (slot === 'gimg') setGeminiImageUrls(prev => [...prev, url])
      else if (slot === 'kref') setKlingRefUrls(prev => prev.length < klingMaxRefs ? [...prev, url] : prev)
      else if (slot === 'mimg') setMotionImageUrl(url)
      else if (slot === 'gpic') setGenjutsuImageUrls(prev => prev.length < genjutsuPictures.max ? [...prev, url] : prev)
      return url
    } finally {
      setUploading(false)
    }
  }

  async function handleNewDirectionPicture(file: File) {
    const slot = selectedModelId === 'gemini-omni-flash' ? 'gimg'
      : selectedModelId === 'kling-3-0' || selectedModelId === 'kling-3-0-turbo' ? 'first'
      : 'i2v'
    const url = await handleFrameUpload(slot, file)
    if (!url) return
    if (slot === 'gimg') setGeminiImageUrls([url])
    if (slot === 'i2v') {
      const next = PICTURE_I2V_MODEL[selectedModelId]
      if (next && next !== selectedModelId) handleModelChange(next)
      setI2vImageUrl(url)
    }
    setPictureName(file.name)
  }

  // ENG-1729: a clip on Fish's panel moves Wan 3.0 to Reference mode. A photo already picked
  // stays on as a reference image so the person's work is not dropped.
  function handleNewDirectionVideo(file: File) {
    const photo = i2vImageUrl
    handleModelChange('wan3.0-r2v')
    if (photo) setR2vImageUrls([photo])
    void handleR2vVideoUpload(file)
  }

  function clearNewDirectionPicture() {
    setPictureName(null)
    if (selectedModelId === 'gemini-omni-flash') {
      setGeminiImageUrls([])
      return
    }
    if (selectedModelId === 'kling-3-0' || selectedModelId === 'kling-3-0-turbo') {
      setFirstFrameUrl(null)
      return
    }
    const textModel = PICTURE_T2V_MODEL[selectedModelId]
    if (textModel && textModel !== selectedModelId) handleModelChange(textModel)
    else setI2vImageUrl(null)
  }

  // Shared signed-URL video uploader (bypasses Vercel's 4.5MB body limit). Used by Gemini
  // edit and Kling Motion Control. Returns the public URL, or null on failure (toasts shown).
  async function uploadVideoViaSignedUrl(file: File): Promise<string | null> {
    if (!['video/mp4', 'video/quicktime'].includes(file.type)) { toast.error('Video must be MP4 or MOV.'); return null }
    if (file.size > 50 * 1024 * 1024) { toast.error('Video must be under 50 MB.'); return null }
    // Retry transient 5xx (e.g. Supabase storage "503 Service Unavailable") with a
    // fresh signed URL each attempt (signed upload URLs are single-use).
    for (let attempt = 1; attempt <= 3; attempt++) {
      const signRes = await fetch('/api/v1/ai-videos/upload-video', {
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

  async function readMediaDuration(file: File, element: 'audio' | 'video'): Promise<number | undefined> {
    return new Promise((resolve) => {
      const objectUrl = URL.createObjectURL(file)
      const media = document.createElement(element)
      media.preload = 'metadata'
      media.onloadedmetadata = () => {
        URL.revokeObjectURL(objectUrl)
        resolve(Number.isFinite(media.duration) ? media.duration : undefined)
      }
      media.onerror = () => {
        URL.revokeObjectURL(objectUrl)
        resolve(undefined)
      }
      media.src = objectUrl
    })
  }

  const wanUploads: WanInputUploads = {
    image: async (file) => {
      setWanUploadCount(count => count + 1)
      try {
        if (file.size > maxFileSizeMB * 1024 * 1024) {
          toast.error(`Image is too large. Maximum file size is ${maxFileSizeMB} MB.`)
          throw new Error('Image too large')
        }
        const { valid, error } = await validateImageDimensions(file)
        if (!valid) {
          toast.error(error ?? 'Invalid image dimensions')
          throw new Error('Invalid image dimensions')
        }
        const formData = new FormData()
        formData.append('file', file)
        const res = await fetch('/api/v1/ai-videos/upload-frame', { method: 'POST', body: formData })
        if (!res.ok) {
          const { error: message } = await res.json().catch(() => ({ error: 'Upload failed' }))
          toast.error(message ?? 'Failed to upload image')
          throw new Error(message ?? 'Upload failed')
        }
        const { url } = await res.json()
        return { url, name: file.name }
      } finally {
        setWanUploadCount(count => Math.max(0, count - 1))
      }
    },
    video: async (file) => {
      setWanUploadCount(count => count + 1)
      try {
        const [url, durationSec] = await Promise.all([uploadVideoViaSignedUrl(file), readMediaDuration(file, 'video')])
        if (!url) throw new Error('Video upload failed')
        return { url, name: file.name, ...(durationSec !== undefined && { durationSec }) }
      } finally {
        setWanUploadCount(count => Math.max(0, count - 1))
      }
    },
    audio: async (file) => {
      if (file.size > 15 * 1024 * 1024) {
        toast.error('Audio file is too large. Maximum is 15 MB.')
        throw new Error('Audio too large')
      }
      if (!['audio/mpeg', 'audio/wav', 'audio/x-wav'].includes(file.type)) {
        toast.error('Audio must be WAV or MP3.')
        throw new Error('Invalid audio type')
      }
      setWanUploadCount(count => count + 1)
      try {
        const formData = new FormData()
        formData.append('file', file)
        const res = await fetch('/api/v1/ai-videos/upload-audio', { method: 'POST', body: formData })
        if (!res.ok) {
          const { error } = await res.json().catch(() => ({ error: 'Upload failed' }))
          toast.error(error ?? 'Failed to upload audio')
          throw new Error(error ?? 'Upload failed')
        }
        const [{ url }, durationSec] = await Promise.all([res.json(), readMediaDuration(file, 'audio')])
        return { url, name: file.name, ...(durationSec !== undefined && { durationSec }) }
      } finally {
        setWanUploadCount(count => Math.max(0, count - 1))
      }
    },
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
  async function handleGenjutsuVideoUpload(file: File) {
    setIsUploadingGenjutsuVideo(true)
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
      if (!Number.isFinite(duration) || duration < 4) {
        toast.error('The clip must be at least 4 seconds.')
        return
      }
      if (genjutsuClipTooLong(selectedModelId, duration)) {
        toast.error(genjutsuClipTooLongMessage(selectedModelId))
        return
      }
      const url = await uploadVideoViaSignedUrl(file)
      if (url) {
        setGenjutsuVideoUrl(url)
        setGenjutsuVideoDurationSec(duration)
      }
    } catch {
      toast.error('Could not read the clip. Use an MP4 or MOV.')
    } finally {
      setIsUploadingGenjutsuVideo(false)
    }
  }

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
    if (hiddenSelectedModel) {
      toast.error(HIDDEN_VIDEO_MODEL_UNAVAILABLE)
      return
    }
    if (isEnhancing || prompt.trim().length === 0) return
    // Enhance from the ORIGINAL base, not the enhanced text, so re-clicking re-rolls
    // a fresh enhancement instead of compounding (and stays under the input cap). If
    // the user edited since the last enhance, that edited text becomes the new base.
    const editedSinceEnhance = lastEnhanced !== null && prompt !== lastEnhanced
    const base = !editedSinceEnhance && originalPrompt !== null ? originalPrompt : prompt
    if (editedSinceEnhance || originalPrompt === null) setOriginalPrompt(base)
    setIsEnhancing(true)
    try {
      const res = await fetch('/api/v1/ai-videos/enhance-prompt', {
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
          ...((isSeedance2Model || isMinimaxH3) && s2References.length > 0 && {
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

  function handleCameraModeChange(next: CameraMode) {
    cameraTouchedRef.current = true
    setCameraMode(next)
    if (next === 'static') {
      setCameraMoveKey(null)
      const phrase = cameraPhrase('static')
      if (phrase) setPrompt(current => rewriteCameraPrompt(current, phrase))
      return
    }
    setPrompt(current => rewriteCameraPrompt(current, null))
  }

  function handleCameraMoveSelect(key: string) {
    cameraTouchedRef.current = true
    setCameraMoveKey(key)
    const phrase = cameraPhrase(key)
    if (phrase) setPrompt(current => rewriteCameraPrompt(current, phrase))
  }

  /** New look: Move + a move in one step, from the picker (the switch alone never sets Move). */
  function handleCameraPick(key: string) {
    cameraTouchedRef.current = true
    setCameraMode('move')
    handleCameraMoveSelect(key)
  }

  async function handleSubmit(e?: React.FormEvent, draftPreview = false) {
    e?.preventDefault()
    if (hiddenSelectedModel) {
      toast.error(HIDDEN_VIDEO_MODEL_UNAVAILABLE)
      return
    }
    if (isSubmitting || isImportingReference || (!isGenjutsu && promptLength === 0) || promptLength > maxPromptChars) return
    if (isUploadingFirst || isUploadingLast || isUploadingI2v || isUploadingR2v || isUploadingR2vVideo || isUploadingWanMedia || isUploadingAudio || isUploadingGemini || isUploadingEditVideo || isUploadingKlingRef || isUploadingMotionVideo || isUploadingMotionImage || isUploadingGenjutsuVideo || isUploadingGenjutsuImages) return

    if (usesReferenceZone && lastFrameWithoutFirst(s2References)) {
      toast.error(SEEDANCE_LAST_FRAME_NEEDS_FIRST_MESSAGE)
      return
    }

    // I2V requires an image
    if (isI2V && hasWan27InputContract && !hasWanI2vVisualAnchor(wanI2vMedia)) {
      toast.error('Please upload a start image or video to continue.')
      return
    }
    if (isI2V && !hasWan27InputContract && !i2vImageUrl) {
      toast.error('Please upload an image to animate.')
      return
    }

    // R2V requires at least one reference
    if (isR2V && hasWan27InputContract && !wanR2vMedia.some(item => item.type === 'reference_image' || item.type === 'reference_video')) {
      toast.error('Please upload at least one reference image or video.')
      return
    }
    if (isR2V && !hasWan27InputContract && r2vImageUrls.length === 0 && !r2vVideoUrl) {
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

    if (isGenjutsu) {
      const billed = genjutsuVideoDurationSec == null ? null : genjutsuBillableSeconds(selectedModelId, genjutsuVideoDurationSec)
      if (!genjutsuVideoUrl || billed == null) {
        toast.error('Add a clip of at least 4 seconds.')
        return
      }
      if (genjutsuClipTooLong(selectedModelId, genjutsuVideoDurationSec ?? Number.NaN)) {
        toast.error(genjutsuClipTooLongMessage(selectedModelId))
        return
      }
      if (genjutsuImageUrls.length < genjutsuPictures.min || genjutsuImageUrls.length > genjutsuPictures.max) {
        toast.error(genjutsuTool === 'restyle' ? 'Restyle takes up to 5 extra pictures.' : 'Add between 1 and 8 pictures.')
        return
      }
      if (genjutsuTool === 'restyle' && !genjutsuPresetId) {
        toast.error('Pick a style.')
        return
      }
    }

    if (showCameraControl && cameraMode === 'move' && !cameraMoveKey) {
      toast.error('Pick a camera shot, or switch Camera back to Static.')
      return
    }
    const cameraKey = cameraMode === 'static' ? 'static' : cameraMoveKey
    const cameraLine = cameraKey ? cameraPhrase(cameraKey) : undefined
    const submitPrompt = resolveSubmitCameraPrompt({
      prompt,
      showCameraControl,
      cameraTouched: cameraTouchedRef.current,
      cameraLine,
      cameraAssets,
      refTokens: cameraRefTokens,
    })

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
      'videoUrl', 'imageUrls', 'presetId', 'sourceDurationSec', 'billedSeconds',
    ]) {
      delete submitOptions[key]
    }

    // Seedance 1.5 and Kling 3.0 send both frames. Kling Turbo's picture slot is a
    // start frame only — the provider accepts that and rejects a last frame.
    const klingTurboStartFrame = newDirection && selectedModelId === 'kling-3-0-turbo'
    if (selectedModelId === 'seedance-1-5' || klingSupportsFrames || klingTurboStartFrame) {
      if (firstFrameUrl) submitOptions.firstFrameUrl = firstFrameUrl
      if (lastFrameUrl && (selectedModelId === 'seedance-1-5' || klingSupportsFrames)) {
        submitOptions.lastFrameUrl = lastFrameUrl
      }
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

    // Kling Motion Control inputs. The pills highlight "Follow video" when the value was
    // never stored (Auto → Manual prefill, Try again with a partial options object). Send
    // that highlighted choice; do not leave the field blank for the server to reject.
    if (isGenjutsu && genjutsuVideoUrl && genjutsuVideoDurationSec != null) {
      submitOptions.videoUrl = genjutsuVideoUrl
      submitOptions.imageUrls = genjutsuImageUrls
      submitOptions.sourceDurationSec = genjutsuVideoDurationSec
      if (genjutsuTool === 'restyle') submitOptions.presetId = genjutsuPresetId
    }

    if (klingMotion) {
      submitOptions.characterOrientation = options.characterOrientation === 'image' ? 'image' : 'video'
      submitOptions.motionVideoUrl = motionVideoUrl
      submitOptions.motionImageUrl = motionImageUrl
      // Display metadata only — billing never trusts this (the cap is orientation-pinned
      // server-side); it lets the lightbox explain a short follow against the reference.
      if (motionVideoDurationSec) submitOptions.motionVideoDurationSec = motionVideoDurationSec
    }

    // Seedance 2.0 multimodal references
    if (usesReferenceZone && s2References.length > 0) {
      submitOptions.references = s2References.map(r => ({
        type: r.type,
        url: r.url,
        role: r.role,
        fileName: r.fileName,
        ...(r.durationSec !== undefined && { durationSec: r.durationSec }),
        ...(r.measuredDurationSec !== undefined && r.durationReceipt !== undefined && {
          measuredDurationSec: r.measuredDurationSec,
          durationReceipt: r.durationReceipt,
        }),
      }))
    }

    // I2V image
    if (isI2V && hasWan27InputContract) {
      submitOptions.media = wanI2vMedia
    } else if (isI2V && i2vImageUrl) {
      submitOptions.imgUrl = i2vImageUrl
    }

    // R2V references
    if (isR2V && hasWan27InputContract) {
      submitOptions.media = wanR2vMedia
    } else if (isR2V && r2vImageUrls.length > 0) {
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

    // T2V audio is a soundtrack. Wan I2V driving audio is represented by typed media above.
    if (audioUrl && supportsAudio) {
      submitOptions.audioUrl = audioUrl
    }

    const result = await onSubmit({
      prompt: isGenjutsu && submitPrompt.trim().length === 0 ? '.' : submitPrompt,
      negativePrompt: isSeedance2Model ? undefined : (negativePrompt.trim() || undefined),
      model: selectedModelId,
      options: submitOptions,
      ...(draftPreview ? { draftPreview: true } : {}),
    })

    // Only clear on an accepted submit. A rejection (402 insufficient credits, 429 rate limit,
    // a 400 from a guard) used to run this reset anyway, throwing away the prompt and every
    // upload — including multi-MB motion reference videos — for a job that never started.
    if (!result?.accepted) return

    setPrompt('')
    setCameraMode('static')
    setCameraMoveKey(null)
    cameraTouchedRef.current = false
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
      const res = await fetch('/api/v1/ai-videos/upload-audio', { method: 'POST', body: formData })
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
  const estimateDurationSec = isSeedance2Model && durationSec === -1
    ? getModelDurationBounds(selectedModelId).max
    : durationSec
  const seedance25References = s2References.map(reference => ({
    type: reference.type,
    role: reference.role,
    url: reference.url,
    ...(reference.durationSec !== undefined && { durationSec: reference.durationSec }),
  }))
  const seedance25Tier = selectedModelId === 'seedance-2-5'
    ? classifySeedance25InputTier(seedance25References)
    : undefined
  // The same rule as the server hold (ENG-1334): clips with a server-measured length hold that
  // length; otherwise the model's clip cap (ENG-1193).
  const seedance25MeasuredHold = seedance25Tier === 'with-reference-video'
    ? seedance25MeasuredClipHold(
      estimateDurationSec,
      s2References
        .filter(reference => reference.role === 'reference_video')
        .map(reference => reference.durationReceipt ? reference.measuredDurationSec : undefined),
    )
    : null
  const seedance25ReferenceSeconds = seedance25Tier === 'with-reference-video'
    ? seedance25MeasuredHold?.clipSec ?? seedanceReferenceVideoHoldSeconds(selectedModelId)
    : 0
  const seedance25OutputSeconds = seedance25MeasuredHold?.outputSec ?? estimateDurationSec
  const genjutsuBilled = isGenjutsu && genjutsuVideoDurationSec != null
    ? genjutsuBillableSeconds(selectedModelId, genjutsuVideoDurationSec)
    : null
  const perVideoCost = isGenjutsu
    ? (genjutsuBilled == null ? 0 : genjutsuCreditCost(selectedModelId, resolution, genjutsuBilled))
    : seedance25Tier
    ? calculateSeedance25ReservationCredits(
      seedance25OutputSeconds,
      seedance25Tier,
      seedance25ReferenceSeconds,
      seedance25BillableResolution(resolution),
    )
    : calculateVideoCreditCost(
        selectedModelId,
        estimateDurationSec,
        resolution,
        hasSeedanceVideoInput
          ? seedanceReferenceVideoHoldSeconds(selectedModelId)
          : hasWan3VideoInput
            ? WAN3_REFERENCE_VIDEO_HOLD_SECONDS
            : 0,
        typeof options.generateAudio === 'boolean' ? options.generateAudio : undefined,
      )
  const totalCreditCost = perVideoCost * quantity
  const previewCreditCost = seedance25Tier
    ? calculateSeedance25ReservationCredits(seedance25OutputSeconds, seedance25Tier, seedance25ReferenceSeconds, '480p')
    : 0
  const generateDisabled =
    hiddenSelectedModel ||
    isSubmitting ||
    isImportingReference ||
    (!isGenjutsu && promptLength === 0) ||
    promptLength > maxPromptChars ||
    negativePrompt.length > maxNegativeChars ||
    isUploadingFirst ||
    isUploadingLast ||
    isUploadingI2v ||
    isUploadingR2v ||
    isUploadingR2vVideo ||
    isUploadingWanMedia ||
    isUploadingAudio ||
    isUploadingGemini ||
    isUploadingEditVideo ||
    (isGoogleEdit && !geminiEditVideoUrl) ||
    isUploadingGenjutsuVideo ||
    isUploadingGenjutsuImages ||
    (isGenjutsu && (genjutsuBilled == null || genjutsuImageUrls.length < genjutsuPictures.min || (genjutsuTool === 'restyle' && !genjutsuPresetId))) ||
    (isI2V && hasWan27InputContract && !hasWanI2vVisualAnchor(wanI2vMedia)) ||
    (isI2V && !hasWan27InputContract && !i2vImageUrl) ||
    (isR2V && hasWan27InputContract && !wanR2vMedia.some(item => item.type === 'reference_image' || item.type === 'reference_video')) ||
    (isR2V && !hasWan27InputContract && r2vImageUrls.length === 0 && !r2vVideoUrl) ||
    availableSlots === 0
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
      <div className={newDirection ? 'flex flex-col gap-2 pb-2' : 'px-4 pt-4 pb-2'}>
        {newDirection && (
          <span className="type-label-md text-foreground">Model</span>
        )}
        <div className={newDirection ? 'min-w-0' : undefined}>
          <ModelTabSelector
            selectedModel={selectedModelId}
            showAuto={Boolean(onAutoSelect)}
            autoEnabled={Boolean(onAutoSelect) && !isImportingReference}
            hideProvider={newDirection}
            onSelect={model => model === 'auto' ? onAutoSelect?.() : handleModelChange(model)}
          />
        </div>
      </div>

      {/* Gemini: Generate | Edit video mode toggle. Hidden on Fish's panel. */}
      {!newDirection && isGoogleModel && (
        <div className={newDirection ? 'pt-3 -mb-1' : 'px-6 pt-3 -mb-1'}>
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

      {!newDirection && generationModeOptions(selectedModelId).length > 0 && (
        <div className={newDirection ? 'pt-3 -mb-1' : 'px-6 pt-3 -mb-1'}>
          <div className="flex w-fit gap-1 rounded-lg bg-muted p-0.5" role="group" aria-label="Generation mode">
            {generationModeOptions(selectedModelId).map(choice => {
              const selected = getVideoModelSelection(selectedModelId).mode === choice.mode
              return (
                <button
                  key={choice.mode}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleModelChange(choice.modelId)}
                  className={cn(
                    'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                    selected ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {isVideoGenerationMode(choice.mode) ? GENERATION_MODE_TOGGLE_LABELS[choice.mode] : choice.label}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {newDirection && usesReferenceZone && (
        <div className="pt-4">
          <ReferenceUploadZone
            key={selectedModelId}
            references={s2References}
            onChange={setS2References}
            mode={s2Mode}
            onModeChange={setS2Mode}
            allowedModes={minimaxH3Modes}
            videoLimits={isMinimaxH3 ? 'duration' : 'seedance'}
            referenceLimits={seedanceReferenceLimits(selectedModelId)}
            disabled={isSubmitting}
            tabs
          />
        </div>
      )}

      {/* ── Prompt ── */}
      {/* Fish V01: one photo sits on the first row of the prompt card, then the words. */}
      <div className={newDirection
        ? (showPictureSlot ? 'mt-3 rounded-xl bg-muted p-3' : 'py-4')
        : 'px-6 py-4 lg:border-b lg:border-border'}>
        {showPictureSlot && (
          <div className="mb-2">
            <NewDirectionPictureSlot
              url={pictureUrl}
              fileName={pictureLabel}
              uploading={isUploadingFirst || isUploadingI2v || isUploadingGemini}
              disabled={isSubmitting || isImportingReference}
              onPick={handleNewDirectionPicture}
              onClear={clearNewDirectionPicture}
            />
            {(selectedModelId === 'wan3.0-t2v' || selectedModelId === 'wan3.0-i2v') && (
              <div className="mt-2">
                <NewDirectionVideoSlot
                  uploading={isUploadingR2vVideo}
                  disabled={isSubmitting || isImportingReference}
                  onPick={handleNewDirectionVideo}
                />
              </div>
            )}
          </div>
        )}
        <div className={cn('flex items-center justify-between mb-2', showPictureSlot && 'sr-only')}>
          <label htmlFor="prompt" className="text-sm font-semibold text-foreground">
            {isGoogleEdit ? 'Describe the edit' : isGenjutsu ? 'Optional note' : hasStartFrame ? 'Describe the motion' : isR2V ? 'Describe the scene' : klingMotion ? 'Describe outfit, scene & extras' : 'Describe your video'}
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
          disabled={isImportingReference}
          placeholder={
            isImportingReference ? 'Suggesting what should move… you can edit this'
            : isGoogleEdit ? 'Make the mirror ripple when she touches it. Keep everything else the same...'
            : isGenjutsu ? 'Optional. Leave this blank if the clip and pictures are enough.'
            : klingMotion ? 'A man in an emerald green suit, dancing in a sunlit plaza, palm trees behind... (motion comes from your video)'
            : hasStartFrame ? 'The subject slowly turns to face the camera, hair blowing in the wind...'
            : isR2V && hasWan27InputContract ? 'Image 1, the orange cat, walks through a rainy neon street. Slow tracking shot.'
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
            'text-foreground placeholder:text-muted-foreground/60',
            'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            'transition-colors',
            showPictureSlot
              ? 'border-0 bg-transparent px-1 focus-visible:ring-0'
              : 'bg-background',
            !showPictureSlot && (promptLength > maxPromptChars ? 'border-destructive' : 'border-input')
          )}
          maxLength={maxPromptChars + 100}
        />

        {prompt.trim().length > 0 && !selectedModelId.startsWith('wan') && (() => {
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
                disabled={hiddenSelectedModel || isEnhancing || isSubmitting || mediaRefsBlockEnhance}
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
                      ? `Enhance (Seedance 2.5) · ${ENHANCE_COST_LABEL}`
                      : isSeedance2Model ? `Enhance (Seedance 2.0) · ${ENHANCE_COST_LABEL}` : isSeedance ? `Enhance (1.5) · ${ENHANCE_COST_LABEL}` : `Enhance · ${ENHANCE_COST_LABEL}`}
                  </>
                )}
              </Button>
            </div>
          )
        })()}
      </div>

      {/* ── Settings ── */}
      <div className={newDirection ? 'py-5 space-y-4' : 'px-6 py-5 space-y-4'}>
        {/* I2V: Image upload (required) — drag-and-drop */}
        {isI2V && hasWan27InputContract && (
          <WanI2vInputSection media={wanI2vMedia} onChange={setWanI2vMedia} uploads={wanUploads} />
        )}

        {isI2V && !hasWan27InputContract && !showPictureSlot && (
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
        {isR2V && hasWan27InputContract && (
          <WanR2vInputSection media={wanR2vMedia} onChange={setWanR2vMedia} uploads={wanUploads} />
        )}

        {isR2V && !hasWan27InputContract && (
          <div>
            <label className="text-xs text-muted-foreground mb-2 block">
              Reference images <span className="text-destructive">*</span>
            </label>
            <ImageDropZone
              urls={r2vImageUrls}
              maxFiles={r2vMaxReferences}
              isUploading={isUploadingR2v}
              onUpload={(files) => handleMultiFileUpload('r2v', files)}
              onClear={(i) => setR2vImageUrls(prev => prev.filter((_, j) => j !== i))}
              maxSizeMB={maxFileSizeMB}
              helpText={`Upload 1–${r2vMaxReferences} reference images for character-consistent generation.`}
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
                <p className="mt-1 text-[10px] text-muted-foreground/60">Input video seconds are billed. Unused held usage comes back after completion.</p>
              </div>
            )}
          </div>
        )}

        {/* Gemini GENERATE: optional image attach — Omni infers the task from what you add */}
        {isGoogleModel && geminiMode === 'generate' && !showPictureSlot && (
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
                  onClick={() => {
                    setGeminiEditVideoUrl(null)
                    setGeminiEditDurationSec(null)
                    if (newDirection) setGeminiMode('generate')
                  }}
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

        {/* Current form keeps the Text / Frames / References dropdown. */}
        {!newDirection && usesReferenceZone && (
          <ReferenceUploadZone
            key={selectedModelId}
            references={s2References}
            onChange={setS2References}
            mode={s2Mode}
            onModeChange={setS2Mode}
            allowedModes={minimaxH3Modes}
            videoLimits={isMinimaxH3 ? 'duration' : 'seedance'}
            referenceLimits={seedanceReferenceLimits(selectedModelId)}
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
        {klingSupportsFrames && !showPictureSlot && (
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

        {isGenjutsu && (
          <>
            <div>
              <label className="text-xs text-muted-foreground mb-2 block">
                Clip <span className="text-destructive">*</span>
              </label>
              {genjutsuVideoUrl ? (
                <div className="relative overflow-hidden rounded-lg border border-border">
                  <video src={genjutsuVideoUrl} className="w-full max-h-40 object-contain bg-black" controls muted />
                  <button
                    type="button"
                    onClick={() => { setGenjutsuVideoUrl(null); setGenjutsuVideoDurationSec(null) }}
                    className="absolute top-1.5 right-1.5 rounded-full bg-background/80 p-1 hover:bg-background"
                    aria-label="Remove clip"
                  >
                    <XIcon className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <label className={cn(
                  'flex items-center justify-center gap-2 rounded-lg border border-dashed border-border px-3 py-6 text-xs text-muted-foreground cursor-pointer hover:border-primary/50 transition-colors',
                  isUploadingGenjutsuVideo && 'opacity-60 pointer-events-none',
                )}>
                  {isUploadingGenjutsuVideo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {isUploadingGenjutsuVideo ? 'Uploading…' : `Drop a clip (MP4/MOV, 4–${genjutsuMaxSourceSeconds(selectedModelId)}s, under 50 MB)`}
                  <input
                    type="file" accept="video/mp4,video/quicktime" className="hidden"
                    onChange={e => { const f = e.target.files?.[0]; if (f) void handleGenjutsuVideoUpload(f); e.target.value = '' }}
                  />
                </label>
              )}
              <p className="mt-1.5 text-[10px] text-muted-foreground/60 leading-snug">
                {genjutsuTool === 'object-swap'
                  ? `The first frame should be at least about 640×640. A smaller frame is refunded if it is rejected. Clips can be up to ${genjutsuMaxSourceSeconds(selectedModelId)} seconds.`
                  : `Usage follows the clip: ${genjutsuRateCopy(selectedModelId)} a second at 480p, 720p, and 1080p. Clips can be up to ${genjutsuMaxSourceSeconds(selectedModelId)} seconds.`}
              </p>
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-2 block">
                Pictures {genjutsuPictures.min > 0 ? <span className="text-destructive">*</span> : <span className="text-muted-foreground/50">(optional, up to {genjutsuPictures.max})</span>}
              </label>
              <ImageDropZone
                urls={genjutsuImageUrls}
                maxFiles={genjutsuPictures.max}
                isUploading={isUploadingGenjutsuImages}
                onUpload={(files) => handleMultiFileUpload('gpic', files)}
                onClear={(index) => setGenjutsuImageUrls(prev => prev.filter((_, item) => item !== index))}
                maxSizeMB={maxFileSizeMB}
                helpText={genjutsuTool === 'restyle'
                  ? 'Optional extra pictures. The style picture below is what sets the look.'
                  : '1 to 8 pictures. The look comes from these, not from a preset.'}
              />
            </div>
            {genjutsuTool === 'restyle' && (
              <div>
                <label className="text-xs text-muted-foreground mb-2 block">Style</label>
                <GenjutsuStyleGrid selectedId={genjutsuPresetId} onSelect={setGenjutsuPresetId} />
              </div>
            )}
          </>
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
                Usage is held for the cap ({klingMotionCapSeconds(options.characterOrientation ?? 'video')}s) and the rest comes back at the actual output length.
              </p>
            </div>
          </>
        )}

        {showCameraControl && (newDirection ? (
          <NewDirectionCameraControl
            mode={cameraMode}
            moveKey={cameraMoveKey}
            onStatic={() => handleCameraModeChange('static')}
            onPick={handleCameraPick}
          />
        ) : (
          <CameraMoveControl
            mode={cameraMode}
            moveKey={cameraMoveKey}
            onModeChange={handleCameraModeChange}
            onMoveSelect={handleCameraMoveSelect}
          />
        ))}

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
        {hasDuration && isGenjutsu && (
          <div className="flex items-center justify-between">
            <label className="text-xs text-muted-foreground">Duration</label>
            <span className="text-xs text-muted-foreground">
              {genjutsuBilled == null ? 'follows your clip' : `${genjutsuBilled}s billed`}
            </span>
          </div>
        )}
        {hasDuration && !isGoogleModel && !klingMotion && !isGenjutsu && (newDirection ? (() => {
          const durationOption = wanR2vDurationBounds ? { ...modelOptions.duration, ...wanR2vDurationBounds } : modelOptions.duration
          return (
            <SliderRow
              label="Duration"
              value={durationSec}
              min={durationOption.min ?? 2}
              max={durationOption.max ?? 10}
              step={durationOption.step ?? 1}
              onChange={(v) => handleOptionChange('duration', v)}
              valueLabel={`${durationSec} s`}
              valueText={`${durationSec} seconds`}
            />
          )
        })() : (
          <DurationSlider
            option={wanR2vDurationBounds ? { ...modelOptions.duration, ...wanR2vDurationBounds } : modelOptions.duration}
            value={durationSec}
            onChange={(v) => handleOptionChange('duration', v)}
          />
        ))}

        {/* New look (V01): Resolution sits with the main settings, not in Advanced. */}
        {newDirection && hasResolution && (
          <ResolutionPills
            option={modelOptions.resolution}
            value={resolution}
            onChange={(value) => handleOptionChange('resolution', value)}
          />
        )}

        {newDirection && isSeedance2Model && hasGenerateAudio && (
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

              {hasGenerateAudio && !(newDirection && isSeedance2Model) && (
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

              {hasResolution && !newDirection && (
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

              {supportsAudio && !(isI2V && hasWan27InputContract) && (
                <div>
                  <label className="mb-1.5 block text-xs text-muted-foreground">Custom soundtrack</label>
                  <p className="mb-2 text-[10px] text-muted-foreground/60">WAV or MP3, 2–30s. Replaces automatically generated audio.</p>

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
      <div className={newDirection ? 'pt-4' : 'px-6 py-4 lg:border-t lg:border-border'}>
        {/* Credit cost breakdown. New look: the cost is on the Generate button; only the notes stay. */}
        {newDirection && (isDashScopeModel || selectedModelId === 'seedance-2-5') && (
          <p className="type-caption mb-2 text-muted-foreground">
            {isDashScopeModel
              ? 'DashScope models use more usage than Seedance'
              : `Holds up to ${formatUsageDollars(totalCreditCost)} · You'll only pay for the video you get. Anything unused comes back.`}
          </p>
        )}
        {!newDirection && promptLength > 0 && (
          <div className="mb-3 rounded-lg bg-muted/50 px-3 py-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">
                {durationSec}s × {resolution}{hasSeedanceVideoInput || hasWan3VideoInput ? ' + video reference hold' : ''}{quantity > 1 ? ` × ${quantity}` : ''}
              </span>
              <span className="font-semibold text-foreground">
                {selectedModelId === 'seedance-2-5' ? 'Up to ' : ''}{formatUsageDollars(totalCreditCost)}
              </span>
            </div>
            {isDashScopeModel && (
              <p className="text-[10px] text-muted-foreground/70 mt-0.5">
                DashScope models use more usage than Seedance
              </p>
            )}
            {selectedModelId === 'seedance-2-5' && (
              <p className="text-[10px] text-muted-foreground/70 mt-0.5">
                You&apos;ll only pay for the video you get. Anything unused comes back.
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
        {selectedModelId === 'seedance-2-5' && (
          <div className="mb-2">
            <Button
              type="button"
              variant="outline"
              disabled={generateDisabled}
              onClick={() => void handleSubmit(undefined, true)}
              className="w-full gap-1.5 rounded-xl lg:rounded-sm"
            >
              {isSubmitting ? (
                <>
                  <Spinner className="h-4 w-4" />
                  Generating...
                </>
              ) : (
                <>Preview 480p · {formatUsageDollars(previewCreditCost)}</>
              )}
            </Button>
            <p className="mt-1 text-center text-[10px] text-muted-foreground/70">
              A low-resolution look at this exact take. 1080p is a second charge if you keep it.
            </p>
          </div>
        )}
        {newDirection ? (
          <GenerateButton
            type="submit"
            state={isSubmitting ? 'loading' : generateDisabled ? 'disabled' : 'default'}
            label={quantity === 1 ? 'Generate' : `Generate ${quantity} videos`}
            loadingLabel={isGoogleModel ? 'Generating (~30s)…' : 'Generating…'}
            credits={`${selectedModelId === 'seedance-2-5' ? 'up to ' : ''}${formatUsageDollars(totalCreditCost)}`}
          />
        ) : (
        <Button
          type="submit"
          disabled={generateDisabled}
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
              Generate {quantity} {quantity === 1 ? 'video' : 'videos'} · {formatUsageDollars(totalCreditCost)}
            </>
          )}
        </Button>
        )}
        {/* ENG-1142 (b): "about X% of your week" when this uses more than 2% of it. Seedance 2.5 holds
            its token reservation and settles DOWN to the real count, so it reads "up to". */}
        <UsageCostHint cents={totalCreditCost} upTo={selectedModelId === 'seedance-2-5'} className="mt-2 text-center" />
      </div>
    </form>
  )
})

VideoGeneratorForm.displayName = 'VideoGeneratorForm'
