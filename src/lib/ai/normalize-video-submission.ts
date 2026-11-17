import {
  AI_VIDEO_MODELS,
  calculateVideoCreditCost,
  getModelAudioDefault,
  getModelDurationBounds,
  getModelResolutionChoices,
  isValidModelId,
  isHiddenVideoModel,
  HIDDEN_VIDEO_MODEL_UNAVAILABLE,
  isModelReadyForSubmission,
  isSeedance2,
  isSeedance25,
  klingCharacterOrientation,
  klingMotionCapSeconds,
  resolveModelImageUrl,
  resolveModelResolution,
  resolveStrictFrameRatio,
  SEEDANCE_EXTEND_MAX_CLIP_SECONDS,
  seedanceReferenceLimits,
  seedanceReferenceVideoHoldSeconds,
  seedance25MeasuredClipHold,
  WAN3_REFERENCE_VIDEO_HOLD_SECONDS,
  type SeedanceReferenceLimits,
  validateVideoModelMediaShape,
  type ModelId,
  type Provider,
  SEEDANCE_LAST_FRAME_NEEDS_FIRST_MESSAGE,
  lastFrameWithoutFirst,
} from '@/lib/ai/ai-video-models'
import { genjutsuCreditCost, isGenjutsuModel, normalizeGenjutsuInput } from '@/lib/ai/genjutsu-video'
import {
  classifySeedance25InputTier,
  seedanceReferenceFileName,
  type Seedance2Reference,
  type Seedance2ReferenceRole,
  type SeedanceOptions,
} from '@/lib/ai/ai-video-providers'
import {
  calculateSeedance25ReservationCredits,
  seedance25BillableResolution,
  type Seedance25InputTier,
} from '@/lib/ai/seedance-2-5-pricing'
import type { WanOptions } from '@/lib/ai/dashscope-video-provider'
import { verifyClipReceipt } from '@/lib/ai/reference-clip-receipt'
import { ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'
import { getWanR2vDurationBounds, parseWan27Media, type WanI2vMedia, type WanR2vMedia } from '@/lib/ai/wan-video-inputs'

export interface VideoSubmissionDraft {
  prompt: string
  negativePrompt?: string
  model: ModelId
  options: Record<string, unknown>
}

export interface NormalizedVideoSubmission {
  prompt: string
  negativePrompt?: string
  model: ModelId
  provider: Provider
  duration: number
  resolution: string
  quantity: number
  providerOptions: Record<string, unknown>
  referencedUploads: Array<{ url: string; type: 'image' | 'video' | 'audio'; durationSec?: number }>
  perVideoCost: number
  totalCost: number
  estimateKind: 'exact' | 'maximum_hold' | 'provider_reconciled'
  seedance25Tier?: Seedance25InputTier
  /**
   * The cap hold this job would have had without measured clip lengths (ENG-1334). Set only when a
   * measured hold replaced it, so the face-overflow quote keeps its pre-ENG-1334 floor.
   */
  seedance25CapPerVideoCost?: number
  /** Server-owned. Set only when this request is a Seedance 2.5 480p draft. */
  seedanceDraftRole?: 'preview'
}

export type VideoNormalizationErrorCode =
  | 'invalid_model'
  | 'invalid_prompt'
  | 'model_hidden'
  | 'model_not_ready'
  | 'prompt_too_long'
  | 'invalid_negative_prompt'
  | 'invalid_media'
  | 'invalid_resolution'
  | 'invalid_quantity'

export type VideoNormalizationResult =
  | { ok: true; value: NormalizedVideoSubmission }
  | { ok: false; code: VideoNormalizationErrorCode; message: string }

export interface VideoNormalizationContext {
  pricingMode: 'manual' | 'auto_conservative'
  /** Seedance 2.5 only. Forces one 480p draft and the cheaper token hold. */
  seedanceDraftPreview?: boolean
  /**
   * The person charged. Needed to verify a reference clip's measured-length receipt (ENG-1334);
   * without it every clip keeps the cap hold.
   */
  publisherId?: string
}

const seedance2Roles: readonly Seedance2ReferenceRole[] = [
  'first_frame', 'last_frame', 'reference_image', 'reference_video', 'reference_audio',
]

function invalid(code: VideoNormalizationErrorCode, message: string): VideoNormalizationResult {
  return { ok: false, code, message }
}

function stringOption(options: Record<string, unknown>, key: string): string | undefined {
  return typeof options[key] === 'string' && options[key] ? options[key] : undefined
}

function stringArrayOption(options: Record<string, unknown>, key: string): string[] {
  return Array.isArray(options[key]) ? options[key].filter((value): value is string => typeof value === 'string') : []
}

/** A clip's measured length when its receipt matches this user and this stored file (ENG-1334). */
function verifiedClipSeconds(ref: Record<string, unknown>, publisherId: string | undefined): number | undefined {
  if (!publisherId || typeof ref.url !== 'string' || typeof ref.measuredDurationSec !== 'number') return undefined
  const storagePath = ownAiVideoStoragePath(ref.url, publisherId)
  if (!storagePath) return undefined
  const durationSec = ref.measuredDurationSec
  return verifyClipReceipt({ userId: publisherId, storagePath, durationSec, receipt: ref.durationReceipt }) ? durationSec : undefined
}

function normalizeSeedanceReferences(
  options: Record<string, unknown>,
  limits: SeedanceReferenceLimits,
  /** The clip an extend or edit works on: 4–30 s, per BytePlus's Seedance 2.5 task rules. */
  clipTask: 'extend' | 'edit' | null = null,
  allowFramesWithReferences = false,
  publisherId?: string,
): VideoNormalizationResult | Seedance2Reference[] {
  if (!Array.isArray(options.references)) return []

  const refs = options.references as unknown[]
  let imageCount = 0
  let videoCount = 0
  let audioCount = 0
  let hasFirstLastFrame = false
  let hasReferenceRoles = false
  const normalized: Seedance2Reference[] = []

  for (const entry of refs) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return invalid('invalid_media', 'Each reference must be an object with a URL')
    }
    const ref = entry as Record<string, unknown>
    if (!ref.url || typeof ref.url !== 'string') return invalid('invalid_media', 'Each reference must have a URL')
    if (!ref.role || !seedance2Roles.includes(ref.role as Seedance2ReferenceRole)) {
      return invalid('invalid_media', `Invalid reference role: ${ref.role}`)
    }
    const role = ref.role as Seedance2ReferenceRole
    const expectedType = role === 'reference_video' ? 'video' : role === 'reference_audio' ? 'audio' : 'image'
    if (ref.type !== expectedType) return invalid('invalid_media', 'Reference type does not match its role')
    if (role === 'reference_video' && (
      typeof ref.durationSec !== 'number' || !Number.isFinite(ref.durationSec)
      || ref.durationSec < (clipTask ? 4 : limits.minVideoSec)
      || ref.durationSec > (clipTask ? SEEDANCE_EXTEND_MAX_CLIP_SECONDS : limits.maxVideoSec)
    )) return invalid('invalid_media', clipTask
      ? `The clip to ${clipTask} must be between 4 and ${SEEDANCE_EXTEND_MAX_CLIP_SECONDS} seconds`
      : `Reference video duration must be between ${limits.minVideoSec} and ${limits.maxVideoSec} seconds`)

    if (role === 'first_frame' || role === 'last_frame') hasFirstLastFrame = true
    if (role === 'reference_image' || role === 'reference_video' || role === 'reference_audio') hasReferenceRoles = true
    if (ref.type === 'image') imageCount++
    if (ref.type === 'video') videoCount++
    if (ref.type === 'audio') audioCount++
    const fileName = seedanceReferenceFileName(ref.fileName)
    const measuredDurationSec = role === 'reference_video' ? verifiedClipSeconds(ref, publisherId) : undefined
    normalized.push({
      type: ref.type as Seedance2Reference['type'], url: ref.url, role,
      ...(typeof ref.durationSec === 'number' && { durationSec: ref.durationSec }),
      ...(measuredDurationSec !== undefined && { measuredDurationSec }),
      ...(fileName ? { fileName } : {}),
    })
  }

  if (!allowFramesWithReferences && hasFirstLastFrame && hasReferenceRoles) return invalid('invalid_media', 'First/last frame mode and multimodal reference mode cannot be combined')
  // BytePlus refuses an end picture on its own, calling it "cannot be mixed" (ENG-1331).
  if (lastFrameWithoutFirst(normalized)) {
    return invalid('invalid_media', SEEDANCE_LAST_FRAME_NEEDS_FIRST_MESSAGE)
  }
  if (imageCount > limits.maxImages) return invalid('invalid_media', `Maximum ${limits.maxImages} reference images allowed`)
  if (videoCount > limits.maxVideos) return invalid('invalid_media', `Maximum ${limits.maxVideos} reference videos allowed`)
  if (audioCount > limits.maxAudio) return invalid('invalid_media', `Maximum ${limits.maxAudio} reference audio files allowed`)
  if (refs.length > limits.maxTotal) return invalid('invalid_media', `Maximum ${limits.maxTotal} total references allowed`)
  const totalVideoSeconds = normalized.reduce((sum, ref) => ref.role === 'reference_video' ? sum + (ref.durationSec ?? 0) : sum, 0)
  if (!clipTask && totalVideoSeconds > limits.maxTotalVideoSec) {
    return invalid('invalid_media', `Combined reference video duration must not exceed ${limits.maxTotalVideoSec} seconds`)
  }
  if (audioCount > 0 && imageCount === 0 && videoCount === 0) return invalid('invalid_media', 'Audio references require at least one image or video')
  return normalized
}

/**
 * Validates and canonicalizes request-only video fields. It deliberately has no ownership,
 * service, environment, database, logging, credit, or provider side effects.
 */
export function normalizeVideoSubmission(
  draft: VideoSubmissionDraft,
  context: VideoNormalizationContext,
): VideoNormalizationResult {
  const { model, options } = draft
  if (!isValidModelId(model)) return invalid('invalid_model', 'Invalid model')
  const modelConfig = AI_VIDEO_MODELS[model]
  let prompt = draft.prompt?.trim() ?? ''
  // The generations table requires a prompt of at least one character. A blank Genjutsu
  // note is stored as "." and is not sent to the provider as a creative prompt.
  if (isGenjutsuModel(model) && !prompt) prompt = '.'
  if (!prompt) return invalid('invalid_prompt', 'Prompt is required')
  if (isHiddenVideoModel(model)) return invalid('model_hidden', HIDDEN_VIDEO_MODEL_UNAVAILABLE)
  if (!isModelReadyForSubmission(model)) return invalid('model_not_ready', 'This video model is not ready for submission')
  if (prompt.length > modelConfig.maxPromptChars) return invalid('prompt_too_long', `Prompt exceeds ${modelConfig.maxPromptChars} characters`)
  if (draft.negativePrompt !== undefined && draft.negativePrompt.length > modelConfig.maxNegativePromptChars) {
    return invalid('invalid_negative_prompt', `Negative prompt exceeds ${modelConfig.maxNegativePromptChars} characters`)
  }

  const hasWan27InputContract = 'wan27InputContract' in modelConfig && modelConfig.wan27InputContract === true
  let wan27Media: WanI2vMedia[] | WanR2vMedia[] | undefined
  if (hasWan27InputContract && model === 'wan2.7-i2v') {
    const legacyImageUrl = resolveModelImageUrl(options)
    if (!Array.isArray(options.media) && !legacyImageUrl) {
      const mediaShapeError = validateVideoModelMediaShape(model, options)
      if (mediaShapeError) return invalid('invalid_media', mediaShapeError)
    }
    const media = Array.isArray(options.media)
      ? options.media
      : legacyImageUrl ? [{ type: 'first_frame', url: legacyImageUrl, name: 'input.jpg' }] : undefined
    const parsed = parseWan27Media('i2v', media)
    if (!parsed.ok) return invalid('invalid_media', parsed.error)
    wan27Media = parsed.media
  } else if (hasWan27InputContract && model === 'wan2.7-r2v') {
    if (!Array.isArray(options.media)) {
      const mediaShapeError = validateVideoModelMediaShape(model, options)
      if (mediaShapeError) return invalid('invalid_media', mediaShapeError)
    }
    const parsed = parseWan27Media('r2v', options.media)
    if (!parsed.ok) return invalid('invalid_media', parsed.error)
    wan27Media = parsed.media
  } else {
    const mediaShapeError = validateVideoModelMediaShape(model, options)
    if (mediaShapeError) return invalid('invalid_media', mediaShapeError)
  }

  const isSeedance2Model = isSeedance2(model)
  const extend = options.omniReferenceTaskType === 'extend'
  // BytePlus's edit task is Seedance 2.5 (and 2.5 Flash) only (ENG-1155, ENG-2134).
  const edit = isSeedance25(model) && options.omniReferenceTaskType === 'edit'
  const referencesResult = isSeedance2Model
    ? normalizeSeedanceReferences(options, seedanceReferenceLimits(model), extend ? 'extend' : edit ? 'edit' : null, false, context.publisherId)
    : []
  if (!Array.isArray(referencesResult)) return referencesResult
  const references = referencesResult
  const referenceVideoCount = references.filter(ref => ref.role === 'reference_video').length
  // ENG-1155: Seedance refuses an edit whose length or shape is not the clip's own.
  if (edit && referenceVideoCount !== 1) {
    return invalid('invalid_media', 'An edit needs exactly one video clip')
  }
  // An extend is one clip. The total-length cap is skipped for that task, so extra clips
  // would be billed past the 30 s hold (ENG-1193).
  if (extend && referenceVideoCount !== 1) {
    return invalid('invalid_media', 'An extend needs exactly one video clip')
  }
  const seedanceDraftPreview = context.seedanceDraftPreview === true && model === 'seedance-2-5'
  const resolution = seedanceDraftPreview
    ? '480p'
    : resolveModelResolution(model, options.resolution)
  if (!resolution) return invalid('invalid_resolution', `Resolution must be one of: ${getModelResolutionChoices(model).join(', ')}`)

  const isKlingMotion = 'motionControl' in modelConfig && modelConfig.motionControl === true
  const isGenjutsu = isGenjutsuModel(model)
  const { min, max } = model === 'wan2.7-r2v' && wan27Media
    ? getWanR2vDurationBounds(wan27Media as WanR2vMedia[])
    : getModelDurationBounds(model)
  const rawDuration = Number(options.duration ?? 5)
  let duration = isKlingMotion
    ? klingMotionCapSeconds(options.characterOrientation)
    : (isSeedance2Model && (rawDuration === -1 || edit))
      ? -1
      : Math.min(Math.max(Math.round(rawDuration), min), max)
  const maxQuantity = (modelConfig.options as Record<string, { max?: number }>).quantity?.max ?? 2
  // Draft Preview only forces 480p pricing/resolution — quantity still follows the request
  // (Power Studio Videos 1–2, AI Videos Manual). Do not silently drop multi-draft Runs.
  // One row is created per whole video, so a fractional quantity would charge for a video
  // nobody gets (ENG-1533).
  const rawQuantity = Number(options.quantity ?? 1)
  if (!Number.isInteger(rawQuantity)) return invalid('invalid_quantity', 'Quantity must be a whole number')
  const quantity = Math.min(Math.max(rawQuantity, 1), maxQuantity)
  const generateAudio = typeof options.generateAudio === 'boolean' ? options.generateAudio
    : typeof options.generate_audio === 'boolean' ? options.generate_audio
      : (getModelAudioDefault(model) ?? true)

  const referencedUploads: NormalizedVideoSubmission['referencedUploads'] = []
  let providerOptions: Record<string, unknown>
  if (modelConfig.provider === 'byteplus' && isSeedance2Model) {
    const validRatios = ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive']
    const keepsClipShape = extend || edit
    const requestedRatio = keepsClipShape ? 'adaptive' : (validRatios.includes(options.ratio as string) ? options.ratio as string : 'adaptive')
    providerOptions = {
      ratio: keepsClipShape ? 'adaptive' : resolveStrictFrameRatio(model, requestedRatio, references),
      duration, resolution,
      generate_audio: generateAudio, watermark: false, references,
      ...(extend ? { omni_reference_task_type: 'extend' } : {}),
      // BytePlus checks an edit's rules (one 4–30 s clip, adaptive, -1) before it creates the task.
      ...(edit ? { omni_reference_task_type: 'edit' } : {}),
    }
    referencedUploads.push(...references.map(({ url, type, durationSec }) => ({ url, type, ...(durationSec !== undefined && { durationSec }) })))
  } else if (modelConfig.provider === 'byteplus') {
    const firstFrameUrl = stringOption(options, 'firstFrameUrl')
    const lastFrameUrl = stringOption(options, 'lastFrameUrl')
    const referenceImageUrl = stringOption(options, 'referenceImageUrl')
    if (lastFrameUrl && !firstFrameUrl) return invalid('invalid_media', 'Last frame requires a first frame')
    providerOptions = {
      ratio: ['16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'].includes(options.ratio as string) ? options.ratio : '16:9',
      duration, resolution, generate_audio: generateAudio, watermark: false,
      firstFrameUrl, lastFrameUrl, referenceImageUrl,
    }
    for (const url of [firstFrameUrl, lastFrameUrl, referenceImageUrl]) if (url) referencedUploads.push({ url, type: 'image' })
  } else if (modelConfig.provider === 'kling') {
    const firstFrameUrl = stringOption(options, 'firstFrameUrl')
    const lastFrameUrl = stringOption(options, 'lastFrameUrl')
    const referenceImageUrls = stringArrayOption(options, 'referenceImageUrls')
    if (isKlingMotion) {
      const motionImageUrl = stringOption(options, 'motionImageUrl')
      const motionVideoUrl = stringOption(options, 'motionVideoUrl')
      if (!motionImageUrl) return invalid('invalid_media', 'Motion Control needs an appearance image uploaded through the upload endpoint')
      if (!motionVideoUrl) return invalid('invalid_media', 'Motion Control needs a motion video uploaded through the upload endpoint')
      const characterOrientation = klingCharacterOrientation(options.characterOrientation)
      if (!characterOrientation) return invalid('invalid_media', 'Character orientation must be "video" or "image"')
      providerOptions = {
        duration, resolution, ratio: '16:9', generateAudio, motionControl: true, motionImageUrl, motionVideoUrl,
        characterOrientation,
        ...(typeof options.motionVideoDurationSec === 'number' && options.motionVideoDurationSec > 0 && { motionVideoDurationSec: options.motionVideoDurationSec }),
      }
      referencedUploads.push({ url: motionImageUrl, type: 'image' }, { url: motionVideoUrl, type: 'video' })
    } else {
      if (lastFrameUrl && !firstFrameUrl) return invalid('invalid_media', 'Last frame requires a first frame')
      const supportsFirstLast = 'supportsFirstLastFrame' in modelConfig && modelConfig.supportsFirstLastFrame === true
      if (lastFrameUrl && !supportsFirstLast) return invalid('invalid_media', 'This model does not support first + last frame')
      const supportsReferences = 'supportsReferenceImages' in modelConfig && modelConfig.supportsReferenceImages === true
      if (referenceImageUrls.length > 0 && !supportsReferences) return invalid('invalid_media', 'Reference images are not supported on this model')
      const maxReferences = ('maxReferenceImages' in modelConfig && typeof modelConfig.maxReferenceImages === 'number') ? modelConfig.maxReferenceImages : 0
      if (referenceImageUrls.length > maxReferences) return invalid('invalid_media', `Maximum ${maxReferences} reference images allowed`)
      const ratioChoices = 'ratio' in modelConfig.options
        ? (modelConfig.options as { ratio: { choices: readonly string[] } }).ratio.choices : ['16:9']
      providerOptions = {
        duration, resolution, ratio: ratioChoices.includes(options.ratio as string) ? options.ratio : '16:9', generateAudio,
        ...(firstFrameUrl && { firstFrameUrl }), ...(lastFrameUrl && { lastFrameUrl }),
        ...(referenceImageUrls.length > 0 && { referenceImageUrls }),
      }
      for (const url of [firstFrameUrl, lastFrameUrl, ...referenceImageUrls]) if (url) referencedUploads.push({ url, type: 'image' })
    }
  } else if (modelConfig.provider === 'minimax') {
    const h3Mode = 'minimaxH3' in modelConfig ? modelConfig.minimaxH3 : 'frames'
    const parsed = normalizeSeedanceReferences(options, seedanceReferenceLimits(model), null, true)
    if (!Array.isArray(parsed)) return parsed
    const roleCount = (role: Seedance2ReferenceRole) => parsed.filter(ref => ref.role === role).length
    if (roleCount('first_frame') > 1 || roleCount('last_frame') > 1) {
      return invalid('invalid_media', 'Use at most one first frame and one last frame')
    }
    if (roleCount('last_frame') > 0 && roleCount('first_frame') === 0) {
      return invalid('invalid_media', 'Last frame requires a first frame')
    }
    const hasReferenceRoles = parsed.some(ref => ref.role.startsWith('reference_'))
    if (h3Mode === 'frames' && hasReferenceRoles) {
      return invalid('invalid_media', 'This model takes a first frame and an optional last frame only')
    }
    if (h3Mode === 'reference' && !hasReferenceRoles) {
      return invalid('invalid_media', 'Add at least one reference image, clip, or audio file')
    }
    const ratioChoices = (modelConfig.options as { ratio: { choices: readonly string[] } }).ratio.choices
    providerOptions = {
      duration, resolution,
      ratio: ratioChoices.includes(options.ratio as string) ? options.ratio : '16:9',
      promptExpansionMode: 'disabled',
      references: parsed,
    }
    referencedUploads.push(...parsed.map(({ url, type, durationSec }) => ({ url, type, ...(durationSec !== undefined && { durationSec }) })))
  } else if (modelConfig.provider === 'google') {
    const firstFrameUrl = stringOption(options, 'firstFrameUrl')
    const editVideoUrl = stringOption(options, 'editVideoUrl')
    const referenceUrls = stringArrayOption(options, 'referenceUrls')
    if (referenceUrls.length > 4) return invalid('invalid_media', 'Maximum 4 reference images allowed')
    providerOptions = {
      ratio: ['16:9', '9:16'].includes(options.ratio as string) ? options.ratio : '16:9',
      ...(firstFrameUrl && { firstFrameUrl }), ...(referenceUrls.length > 0 && { referenceUrls }), ...(editVideoUrl && { editVideoUrl }),
    }
    if (firstFrameUrl) referencedUploads.push({ url: firstFrameUrl, type: 'image' })
    referencedUploads.push(...referenceUrls.map(url => ({ url, type: 'image' as const })))
    if (editVideoUrl) referencedUploads.push({ url: editVideoUrl, type: 'video' })
  } else if (hasWan27InputContract) {
    const wanOptions: WanOptions = { duration, resolution, watermark: false, prompt_extend: typeof options.promptExtend === 'boolean' ? options.promptExtend : false }
    if (model !== 'wan2.7-i2v') wanOptions.ratio = ['16:9', '4:3', '1:1', '3:4', '9:16'].includes(options.ratio as string) ? options.ratio as string : '16:9'
    providerOptions = { ...wanOptions, ...(wan27Media && { media: wan27Media }) }
    const audioUrl = stringOption(options, 'audioUrl')
    if (model === 'wan2.7-t2v' && audioUrl) providerOptions.audioUrl = audioUrl
    if (wan27Media) {
      for (const medium of wan27Media) {
        const type = medium.type === 'driving_audio' ? 'audio'
          : medium.type === 'first_clip' || medium.type === 'reference_video' ? 'video' : 'image'
        referencedUploads.push({ url: medium.url, type, ...('durationSec' in medium && { durationSec: medium.durationSec }) })
        if ('reference_voice' in medium && medium.reference_voice) {
          referencedUploads.push({ url: medium.reference_voice, type: 'audio', ...('referenceVoiceDurationSec' in medium && medium.referenceVoiceDurationSec !== undefined && { durationSec: medium.referenceVoiceDurationSec }) })
        }
      }
    }
    if (model === 'wan2.7-t2v' && audioUrl) referencedUploads.push({ url: audioUrl, type: 'audio' })
  } else if (isGenjutsu) {
    const parsed = normalizeGenjutsuInput(model, options, prompt)
    if (!parsed.ok) return invalid('invalid_media', parsed.message)
    duration = parsed.value.billedSeconds
    providerOptions = {
      resolution,
      videoUrl: parsed.value.videoUrl,
      imageUrls: parsed.value.imageUrls,
      sourceDurationSec: parsed.value.sourceDurationSec,
      billedSeconds: parsed.value.billedSeconds,
      ...(parsed.value.presetId ? { presetId: parsed.value.presetId } : {}),
      ...(parsed.value.prompt ? { prompt: parsed.value.prompt } : {}),
    }
    referencedUploads.push({
      url: parsed.value.videoUrl,
      type: 'video',
      durationSec: parsed.value.sourceDurationSec,
    })
    for (const url of parsed.value.imageUrls) referencedUploads.push({ url, type: 'image' })
  } else {
    const wanOptions: WanOptions = { duration, resolution, watermark: false, prompt_extend: typeof options.promptExtend === 'boolean' ? options.promptExtend : false }
    if (!modelConfig.requiresImage) wanOptions.ratio = ['16:9', '4:3', '1:1', '3:4', '9:16'].includes(options.ratio as string) ? options.ratio as string : '16:9'
    const imgUrl = resolveModelImageUrl(options)
    // ENG-1743: Wan 3.0 Prime rejects a last frame without a first frame.
    const lastFrameUrl = stringOption(options, 'lastFrameUrl')
    if (lastFrameUrl && !imgUrl) return invalid('invalid_media', 'Last frame requires a first frame')
    const supportsFirstLast = 'supportsFirstLastFrame' in modelConfig && modelConfig.supportsFirstLastFrame === true
    if (lastFrameUrl && !supportsFirstLast) return invalid('invalid_media', 'This model does not support first + last frame')
    providerOptions = {
      ...wanOptions, ...(imgUrl && { imgUrl }), ...(lastFrameUrl && { lastFrameUrl }),
      ...(Array.isArray(options.media) && { media: options.media }),
    }
    const supportsAudio = 'supportsAudio' in modelConfig && modelConfig.supportsAudio === true
    const audioUrl = stringOption(options, 'audioUrl')
    if (audioUrl && supportsAudio) providerOptions.audioUrl = audioUrl
    if (imgUrl) referencedUploads.push({ url: imgUrl, type: 'image' })
    if (lastFrameUrl) referencedUploads.push({ url: lastFrameUrl, type: 'image' })
    if (Array.isArray(options.media)) {
      for (const medium of options.media) {
        if (medium && typeof medium === 'object' && typeof (medium as Record<string, unknown>).url === 'string') {
          const record = medium as Record<string, unknown>
          referencedUploads.push({ url: record.url as string, type: record.type === 'video' ? 'video' : record.type === 'audio' ? 'audio' : 'image' })
        }
      }
    }
    if (audioUrl && supportsAudio) referencedUploads.push({ url: audioUrl, type: 'audio' })
  }

  const billableDuration = duration === -1 ? max : duration
  const seedance25Tier = isSeedance25(model) ? classifySeedance25InputTier(references) : undefined
  const referenceVideoDuration = references.reduce((sum, ref) => ref.role === 'reference_video' ? sum + (ref.durationSec ?? 0) : sum, 0)
  // ENG-1142: a reference clip is billed on clip seconds + new seconds. Seedance and Wan 3.0 R2V
  // hold the clip at the model's cap, never the claimed length (ENG-1193); the reconcile settles
  // to the real tokens.
  const seedanceClipHoldSeconds = seedanceReferenceVideoHoldSeconds(model, extend || edit)
  // ENG-1334: clips with a verified measured length hold what BytePlus can bill. An edit's output is
  // its clip's length; any other output is the length asked for or the clip's, whichever is longer.
  // An extend keeps the 30 s rule (ENG-1155).
  const seedance25MeasuredHold = isSeedance25(model) && !extend
    ? seedance25MeasuredClipHold(
      edit ? 0 : billableDuration,
      references.filter(ref => ref.role === 'reference_video').map(ref => ref.measuredDurationSec),
      model,
    )
    : null
  const wan3HasReferenceVideo = model === 'wan3.0-r2v' && Array.isArray(options.media)
    && options.media.some(entry => !!entry && typeof entry === 'object'
      && ((entry as Record<string, unknown>).type === 'video' || (entry as Record<string, unknown>).type === 'reference_video'))
  const holdSeconds = references.some(ref => ref.role === 'reference_video')
    ? seedanceClipHoldSeconds
    : wan3HasReferenceVideo ? WAN3_REFERENCE_VIDEO_HOLD_SECONDS : referenceVideoDuration
  const perVideoCost = isGenjutsu
    ? genjutsuCreditCost(model, resolution, duration)
    : seedance25Tier
    ? calculateSeedance25ReservationCredits(
      seedance25MeasuredHold?.outputSec ?? billableDuration,
      seedance25Tier,
      seedance25Tier === 'with-reference-video' ? seedance25MeasuredHold?.clipSec ?? seedanceClipHoldSeconds : 0,
      seedance25BillableResolution(resolution),
      isSeedance25(model) ? model : undefined,
    )
    // Kling: sound costs ~50% more; the hold and the reconcile read the same flag.
    : calculateVideoCreditCost(model, billableDuration, resolution, holdSeconds, generateAudio)
  const estimateKind: NormalizedVideoSubmission['estimateKind'] = isSeedance25(model)
    ? 'provider_reconciled' : (duration === -1 || isKlingMotion ? 'maximum_hold' : 'exact')
  return { ok: true, value: {
    prompt, ...(draft.negativePrompt !== undefined && { negativePrompt: draft.negativePrompt }), model, provider: modelConfig.provider,
    duration, resolution, quantity, providerOptions, referencedUploads, perVideoCost, totalCost: perVideoCost * quantity,
    estimateKind, ...(seedance25Tier && { seedance25Tier }),
    ...(seedance25Tier === 'with-reference-video' && seedance25MeasuredHold && {
      seedance25CapPerVideoCost: calculateSeedance25ReservationCredits(
        billableDuration, seedance25Tier, seedanceClipHoldSeconds, seedance25BillableResolution(resolution),
        isSeedance25(model) ? model : undefined,
      ),
    }),
    ...(seedanceDraftPreview && { seedanceDraftRole: 'preview' as const }),
  } }
}
