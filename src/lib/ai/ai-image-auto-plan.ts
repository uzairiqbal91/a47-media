import { createHash } from 'crypto'
import { z } from 'zod'
import {
  imageCreditsPerImage,
  MAX_REFERENCE_IMAGES,
  VALID_GPT_QUALITIES,
  VALID_GPT_SIZES,
  VALID_MODELS,
  isGptImageModelId,
  isImageModelId,
  maxBatchFor,
  maxReferenceImagesFor,
  type ChoosableImageModelId,
  type ImageModelId,
} from '@/lib/ai/ai-image-models'

const AUTO_MODEL_PRIORITY = [
  'gpt-image-2.5-sunburst',
  'gpt-image-2.5-flare',
  'nano-banana-pro',
  'nano-banana-flash',
  'seedream-pro',
  'seedream',
] as const satisfies readonly ChoosableImageModelId[]

const BATCH_MODEL_ORDER = ['seedream', 'seedream-pro'] as const satisfies readonly ChoosableImageModelId[]

const HEAVY_REFERENCE_ORDER = ['nano-banana-pro', 'seedream'] as const satisfies readonly ChoosableImageModelId[]

const REFERENCE_SPECIALIST_ORDER = [
  'seedream-pro',
  'nano-banana-pro',
  'gpt-image-2.5-sunburst',
  'gpt-image-2.5-flare',
  'nano-banana-flash',
  'seedream',
] as const satisfies readonly ChoosableImageModelId[]

const AUTO_REASON_CODES = [
  'general_quality',
  'batch_generation',
  'reference_editing',
  'prompt_fidelity',
  'text_rendering',
  'fast_single_image',
  'automatic_fallback',
] as const

const REASON_COPY: Record<AutoImageReasonCode, string> = {
  general_quality: 'Best for fast, high-quality image generation.',
  batch_generation: 'Best for generating multiple images in one request.',
  reference_editing: 'Best for preserving reference consistency and targeted edits.',
  prompt_fidelity: 'Best for precise prompt following and detailed single images.',
  text_rendering: 'Best for visible text, posters, packaging, and complex references.',
  fast_single_image: 'Best for fast, cost-efficient single-image creation.',
  automatic_fallback: 'Recommended automatically.',
}

export type AutoImageReasonCode = typeof AUTO_REASON_CODES[number]

export function isAutoImageReasonCode(value: unknown): value is AutoImageReasonCode {
  return typeof value === 'string' && (AUTO_REASON_CODES as readonly string[]).includes(value)
}

export interface AutoImageInputs {
  prompt: string
  referenceImages: string[]
  imageCount: number
}

export const AUTO_IMAGE_INTENTS = [
  'new_image',
  'reference_edit',
  'precise_composition',
  'text_layout',
  'product_brand',
  'character_consistency',
  'fast_draft',
] as const

export type AutoImageIntent = typeof AUTO_IMAGE_INTENTS[number]

export const AUTO_IMAGE_INTENT_LABELS: Record<AutoImageIntent, string> = {
  new_image: 'New image',
  reference_edit: 'Reference edit',
  precise_composition: 'Precise composition',
  text_layout: 'Text-heavy layout',
  product_brand: 'Product or brand asset',
  character_consistency: 'Character consistency',
  fast_draft: 'Fast draft',
}

const REFERENCE_INTENTS = new Set<AutoImageIntent>([
  'reference_edit', 'precise_composition', 'product_brand', 'character_consistency',
])

const AUTO_MODEL_RANKINGS: Record<AutoImageIntent, readonly ChoosableImageModelId[]> = {
  new_image: AUTO_MODEL_PRIORITY,
  reference_edit: REFERENCE_SPECIALIST_ORDER,
  precise_composition: AUTO_MODEL_PRIORITY,
  text_layout: ['nano-banana-pro', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare', 'nano-banana-flash', 'seedream-pro', 'seedream'],
  product_brand: AUTO_MODEL_PRIORITY,
  character_consistency: AUTO_MODEL_PRIORITY,
  fast_draft: ['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'nano-banana-flash', 'nano-banana-pro', 'seedream-pro', 'seedream'],
}

export interface AutoImagePlan {
  version: 1
  inputFingerprint: string
  model: ImageModelId
  aspectRatio: string
  quality: string
  size: string
  imageCount: number
  reasonCode: AutoImageReasonCode
  reason: string
  warnings: string[]
  estimatedCredits: number
  source: 'ai' | 'deterministic'
  /** Server-derived Auto intent. Omitted only for legacy plans already in memory. */
  intent?: AutoImageIntent
}

/** Availability is supplied by the server configuration boundary, never the browser. */
export type ImageModelAvailability = Readonly<Partial<Record<ImageModelId, boolean>>>

const autoImageCandidateSchema = z.object({
  model: z.enum(VALID_MODELS),
  aspectRatio: z.string().optional(),
  quality: z.string().optional(),
  size: z.string().optional(),
  reasonCode: z.enum(AUTO_REASON_CODES),
})

export type AutoImageCandidate = z.infer<typeof autoImageCandidateSchema>

function assertSupportedInputs(inputs: AutoImageInputs): void {
  if (inputs.referenceImages.length > MAX_REFERENCE_IMAGES) {
    throw new RangeError(`Auto supports up to ${MAX_REFERENCE_IMAGES} reference images`)
  }
  if (!Number.isInteger(inputs.imageCount) || inputs.imageCount < 1) {
    throw new RangeError('Image count must be a positive whole number')
  }
}

function supportsAspectRatio(model: ImageModelId): boolean {
  return isGptImageModelId(model) || model === 'nano-banana-pro' || model === 'nano-banana-flash'
}

function normalizedAspectRatio(candidate: AutoImageCandidate): string {
  if (!supportsAspectRatio(candidate.model)) return ''
  return candidate.aspectRatio && VALID_GPT_SIZES.includes(candidate.aspectRatio as typeof VALID_GPT_SIZES[number])
    ? candidate.aspectRatio
    : '1:1'
}

function normalizedQuality(candidate: AutoImageCandidate): string {
  if (!isGptImageModelId(candidate.model)) return ''
  if (candidate.quality && VALID_GPT_QUALITIES.includes(candidate.quality as typeof VALID_GPT_QUALITIES[number])) {
    return candidate.quality
  }
  return candidate.model === 'gpt-image-2.5-flare' ? 'low' : 'medium'
}

export function autoImageReasonCodeFor(model: ImageModelId, imageCount: number): AutoImageReasonCode {
  if (imageCount > 1) return 'batch_generation'
  if (model === 'seedream-pro') return 'reference_editing'
  if (model === 'gpt-image-2.5-sunburst') return 'prompt_fidelity'
  if (model === 'gpt-image-2.5-flare' || model === 'nano-banana-flash') return 'fast_single_image'
  if (model === 'nano-banana-pro') return 'text_rendering'
  return 'general_quality'
}

function candidateFor(model: ChoosableImageModelId, imageCount: number): AutoImageCandidate {
  return {
    model,
    reasonCode: autoImageReasonCodeFor(model, imageCount),
  }
}

export function eligibleAutoImageModels(
  inputs: AutoImageInputs,
  availability: ImageModelAvailability,
): AutoImageCandidate[] {
  assertSupportedInputs(inputs)

  return AUTO_MODEL_PRIORITY
    .filter(model => availability[model])
    .filter(model => inputs.imageCount <= maxBatchFor(model))
    .filter(model => inputs.referenceImages.length <= maxReferenceImagesFor(model))
    .map(model => candidateFor(model, inputs.imageCount))
}

/** Return the eligible candidates in the reviewed capability order for one inferred intent. */
export function rankAutoImageModels(
  intent: AutoImageIntent,
  inputs: AutoImageInputs,
  availability: ImageModelAvailability,
): AutoImageCandidate[] {
  const eligible = eligibleAutoImageModels(inputs, availability)
  const eligibleByModel = new Map(eligible.map(candidate => [candidate.model, candidate]))
  const modelOrder = inputs.imageCount > 1
    ? BATCH_MODEL_ORDER
    : inputs.referenceImages.length > 10
      ? HEAVY_REFERENCE_ORDER
      : inputs.referenceImages.length > 0 && REFERENCE_INTENTS.has(intent)
        ? REFERENCE_SPECIALIST_ORDER
        : AUTO_MODEL_RANKINGS[intent]

  return modelOrder.flatMap(model => {
    const candidate = eligibleByModel.get(model)
    return candidate ? [candidate] : []
  })
}

export function autoImageInputFingerprint(inputs: AutoImageInputs): string {
  const stableInputs = JSON.stringify({
    prompt: inputs.prompt.trim(),
    referenceImages: inputs.referenceImages,
    imageCount: inputs.imageCount,
  })
  return createHash('sha256').update(stableInputs).digest('hex')
}

export function normalizeAutoImageCandidate(
  candidate: AutoImageCandidate,
  inputs: AutoImageInputs,
): AutoImagePlan {
  assertSupportedInputs(inputs)
  const parsedCandidate = autoImageCandidateSchema.parse(candidate)
  const aspectRatio = normalizedAspectRatio(parsedCandidate)
  const quality = normalizedQuality(parsedCandidate)
  const size = supportsAspectRatio(parsedCandidate.model) ? aspectRatio : '2K'
  const warnings = parsedCandidate.model.startsWith('seedream') && inputs.imageCount > 1
    ? ['This batch uses Seedream’s fixed 2K output.']
    : []

  return {
    version: 1,
    inputFingerprint: autoImageInputFingerprint(inputs),
    model: parsedCandidate.model,
    aspectRatio,
    quality,
    size,
    imageCount: inputs.imageCount,
    reasonCode: parsedCandidate.reasonCode,
    reason: REASON_COPY[parsedCandidate.reasonCode],
    warnings,
    // ENG-1142: usage cents held for the batch (a GPT image settles down to its exact cost).
    estimatedCredits: inputs.imageCount * imageCreditsPerImage(parsedCandidate.model, quality),
    source: 'ai',
  }
}

export function deterministicAutoImagePlan(
  inputs: AutoImageInputs,
  availability: ImageModelAvailability,
): AutoImagePlan {
  const candidate = rankAutoImageModels('new_image', inputs, availability)[0]
  if (!candidate) {
    throw new RangeError('No configured image model can accept these inputs')
  }

  return {
    ...normalizeAutoImageCandidate({ ...candidate, reasonCode: 'automatic_fallback' }, inputs),
    source: 'deterministic',
  }
}

export function normalizeAutoImageSubmission(plan: AutoImagePlan): {
  model: ImageModelId
  aspectRatio: string
  quality: string
  size: string
  imageCount: number
} {
  // The route answers a plan on a retired model as stale (409) before it gets here; this narrows the type.
  if (!isImageModelId(plan.model)) throw new RangeError('Auto plan names a model that is no longer offered')
  const normalized = normalizeAutoImageCandidate({
    model: plan.model,
    aspectRatio: plan.aspectRatio,
    quality: plan.quality,
    size: plan.size,
    reasonCode: plan.reasonCode,
  }, {
    prompt: '',
    referenceImages: [],
    imageCount: plan.imageCount,
  })

  return {
    model: normalized.model,
    aspectRatio: normalized.aspectRatio,
    quality: normalized.quality,
    size: normalized.size,
    imageCount: normalized.imageCount,
  }
}
