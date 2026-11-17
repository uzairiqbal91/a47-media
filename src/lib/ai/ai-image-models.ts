/**
 * AI Image Generator — model configuration & types
 * Shared between frontend (form options) and backend (validation + API calls).
 */

import { DEFAULT_GPT_IMAGE_MODEL } from './graphic-ladder-limits'
import { imageUsageCents } from '@/lib/usage/prices'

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

export type ImageSize =
  | '2K'                                            // Seedream
  | '1:1' | '9:16' | '16:9'                         // GPT Image 2 aspect ratios
  | '1024x1024' | '1024x1536' | '1536x1024'         // Legacy pixel sizes (existing DB rows)
  | '720x1440' | '1440x720'                         // Undocumented legacy DB rows
export type ImageStatus = 'pending' | 'processing' | 'completed' | 'failed'

export const IMAGE_SIZE_LABELS: Record<ImageSize, string> = {
  '2K': '2K',
  '1:1': 'Square (1:1)',
  '9:16': 'Portrait (9:16)',
  '16:9': 'Landscape (16:9)',
  // Legacy pixel labels for existing DB rows
  '1024x1024': 'Square (1024×1024)',
  '1024x1536': 'Portrait (1024×1536)',
  '1536x1024': 'Landscape (1536×1024)',
  '720x1440': 'Portrait (720×1440)',
  '1440x720': 'Landscape (1440×720)',
}

// ── GPT Image 2 ──

export const GPT_IMAGE_2_QUALITIES = {
  low: 'Low — fastest, cheapest',
  medium: 'Medium — balanced',
  high: 'High — best quality',
} as const

export const GPT_IMAGE_2_SIZES = {
  '1:1': 'Square (1:1)',
  '9:16': 'Portrait (9:16)',
  '16:9': 'Landscape (16:9)',
} as const

export type GptImage2Quality = keyof typeof GPT_IMAGE_2_QUALITIES
export type GptImage2Size = keyof typeof GPT_IMAGE_2_SIZES
export const GPT_IMAGE_MODEL_IDS = [
  'gpt-image-2',
  'gpt-image-2.5-flare',
  'gpt-image-2.5-sunburst',
] as const
export type GptImageModelId = typeof GPT_IMAGE_MODEL_IDS[number]
export type ImageModelId = 'seedream' | 'seedream-pro' | 'seedream-5-5' | GptImageModelId | 'nano-banana-pro' | 'nano-banana-flash'

export function isGptImageModelId(model: unknown): model is GptImageModelId {
  return GPT_IMAGE_MODEL_IDS.includes(model as GptImageModelId)
}
/** `auto` is a Studio UI selection, never a provider or persisted model ID. */
export type ImageModelSelection = 'auto' | ImageModelId

export const AI_IMAGE_MODELS: Record<ImageModelId, {
  label: string
  provider: string
  description: string
}> = {
  'seedream': {
    label: 'Seedream 5.0',
    provider: 'BytePlus',
    description: 'Fast, high-res. Supports reference images.',
  },
  'seedream-pro': {
    label: 'Seedream 5.0 Pro',
    provider: 'BytePlus',
    description: 'Premium tier. Best reference consistency and image editing.',
  },
  'seedream-5-5': {
    label: 'Seedream 5.5',
    provider: 'BytePlus',
    description: 'Newest Seedream. Consistent edits across turns, up to 10 reference images.',
  },
  'gpt-image-2': {
    label: 'GPT Image 2',
    provider: 'OpenAI',
    description: 'Multiple quality tiers. Strong prompt following.',
  },
  'gpt-image-2.5-flare': {
    label: 'GPT Image 2.5 Flare',
    provider: 'OpenAI',
    description: 'Fast GPT Image 2.5 generation with strong prompt following.',
  },
  'gpt-image-2.5-sunburst': {
    label: 'GPT Image 2.5 Sunburst',
    provider: 'OpenAI',
    description: 'GPT Image 2.5 generation tuned for higher visual quality.',
  },
  'nano-banana-pro': {
    label: 'Nano Banana Pro',
    provider: 'Google',
    description: 'Direct Gemini generation. Strong reference and text rendering.',
  },
  'nano-banana-flash': {
    label: 'Nano Banana Flash',
    provider: 'Google',
    description: 'Fast Gemini generation. Strong all-around image creation and editing.',
  },
}

export type ImageModelDisplay = { label: string; provider: string }

export function imageModelDisplay(model: string | null | undefined): ImageModelDisplay | null {
  if (!model) return null
  // ENG-1495 — a transparent cut-out from Power Studio, not a generation model.
  if (model === 'birefnet-v2') return { label: 'Background removed', provider: 'fal' }
  const id = imageModelIdFromStored(model)
  if (!id) return { label: model, provider: 'Image model' }
  const display = AI_IMAGE_MODELS[id]
  return { label: display.label, provider: display.provider }
}

/**
 * ENG-1138 — ids no longer offered, each read as the model that replaced it. GPT Image 2 stays in
 * {@link ImageModelId} so its stored rows keep their label, but nothing new is painted with it: a
 * request, a saved Power Studio node or a remix that names it runs on the shared GPT default.
 */
export const RETIRED_IMAGE_MODELS = {
  'gpt-image-2': DEFAULT_GPT_IMAGE_MODEL,
} as const satisfies Partial<Record<ImageModelId, ImageModelId>>
export type RetiredImageModelId = keyof typeof RETIRED_IMAGE_MODELS

/** A model choice as it will run: a retired id becomes its replacement, anything else is unchanged. */
export function resolveImageModelChoice<T extends string>(model: T): Exclude<T, RetiredImageModelId> | typeof DEFAULT_GPT_IMAGE_MODEL {
  return (RETIRED_IMAGE_MODELS as Record<string, typeof DEFAULT_GPT_IMAGE_MODEL>)[model]
    ?? model as Exclude<T, RetiredImageModelId>
}

/** The models a request may choose — every {@link ImageModelId} except the retired ones. */
export const VALID_MODELS = ['seedream', 'seedream-pro', 'seedream-5-5', 'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst', 'nano-banana-pro', 'nano-banana-flash'] as const satisfies readonly Exclude<ImageModelId, RetiredImageModelId>[]
export type ChoosableImageModelId = typeof VALID_MODELS[number]
const _everyLiveModelChoosable: Exclude<ImageModelId, RetiredImageModelId> extends ChoosableImageModelId ? true : never = true
void _everyLiveModelChoosable
export const VALID_GPT_QUALITIES = ['low', 'medium', 'high'] as const
export const VALID_GPT_SIZES = ['1:1', '9:16', '16:9'] as const

export function isImageModelId(model: string): model is ChoosableImageModelId {
  return (VALID_MODELS as readonly string[]).includes(model)
}

export interface AiImageGeneration {
  id: string
  publisher_id: string
  prompt: string
  negative_prompt?: string | null
  size: ImageSize
  model?: string | null
  quality?: GptImage2Quality | null
  status: ImageStatus
  image_url?: string | null
  thumbnail_url?: string | null
  storage_path?: string | null
  reference_image_url?: string | null
  batch_id?: string | null
  error_message?: string | null
  deleted_at?: string | null
  /** Unified library metadata, when loaded for creator surfaces. */
  display_name?: string | null
  is_favorite?: boolean
  created_at: string
  updated_at: string
  /** Null for Image Studio. `power-studio` and `story-studio` belong to their own views. */
  source?: string | null
  /** Present only in the unified Creative archive. */
  sourceLabel?: string
}

export const SEEDREAM_MODEL = 'seedream-5-0-260128'
export const SEEDREAM_PRO_MODEL = 'dola-seedream-5-0-pro-260628'
/** ENG-2140 — Seedream 5.5 takes the 5.0 Pro request shape (no batch/stream/negative_prompt params). */
export const SEEDREAM_5_5_MODEL = 'dola-seedream-5-5-261028'
/** The value STORED in `ai_image_generations.model`, guarded by `ai_image_generations_model_check`.
 *  This is a provenance id, not a provider address: changing it needs a widening migration first
 *  (see `supabase/migrations/20260824_add_nano_banana_pro_image_model.sql`), and old rows keep the
 *  value they were written with. Google's own model id lives in `gemini-image.ts` and may be
 *  versioned or renamed WITHOUT touching this constant or the CHECK. */
export const NANO_BANANA_PRO_MODEL = 'gemini-3-pro-image'
/** Stored provenance for the consumer Studio's fast Gemini model. Google's provider endpoint is
 * deliberately kept in `gemini-image.ts`, separately from this database-constrained value. */
export const NANO_BANANA_FLASH_MODEL = 'gemini-3.1-flash-image'

export const PERSISTED_IMAGE_MODEL: Record<ImageModelId, string> = {
  seedream: SEEDREAM_MODEL,
  'seedream-pro': SEEDREAM_PRO_MODEL,
  'seedream-5-5': SEEDREAM_5_5_MODEL,
  'gpt-image-2': 'gpt-image-2',
  'gpt-image-2.5-flare': 'gpt-image-2.5-flare',
  'gpt-image-2.5-sunburst': 'gpt-image-2.5-sunburst',
  'nano-banana-pro': NANO_BANANA_PRO_MODEL,
  'nano-banana-flash': NANO_BANANA_FLASH_MODEL,
}

export function persistImageModel(model: ImageModelId): string {
  return PERSISTED_IMAGE_MODEL[model]
}

export function imageModelIdFromStored(model: string | null | undefined): ImageModelId | null {
  if (!model) return null
  if (model === 'seedream' || model === SEEDREAM_MODEL) return 'seedream'
  if (model === 'seedream-pro' || model === SEEDREAM_PRO_MODEL) return 'seedream-pro'
  if (model === 'seedream-5-5' || model === SEEDREAM_5_5_MODEL) return 'seedream-5-5'
  if (model === 'gpt-image-2') return 'gpt-image-2'
  if (model === 'gpt-image-2.5-flare') return 'gpt-image-2.5-flare'
  if (model === 'gpt-image-2.5-sunburst') return 'gpt-image-2.5-sunburst'
  if (model === 'nano-banana-pro' || model === NANO_BANANA_PRO_MODEL) return 'nano-banana-pro'
  if (model === 'nano-banana-flash' || model === NANO_BANANA_FLASH_MODEL) return 'nano-banana-flash'
  return null
}

export { isExactCostImageModel } from '@/lib/usage/prices'

export const SEEDREAM_ENDPOINT = 'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations'
export const MAX_PROMPT_LENGTH = 1000
export const MAX_NEGATIVE_PROMPT_LENGTH = 500
export const MAX_BATCH_SIZE = 4
/** ENG-1142: usage cents per image — charged for fixed-price models, HELD for GPT images (Flare),
 *  which settle to the exact OpenRouter cost × 2.25 after the call. Single source of truth for the
 *  route's deduction and for help content (prices live in `@/lib/usage/prices`). A retired id is
 *  priced as the model it runs as. */
export function imageCreditsPerImage(model: string, quality: string | null | undefined): number {
  return imageUsageCents(resolveImageModelChoice(model), quality)
}
export const MAX_REFERENCE_IMAGE_SIZE = 10 * 1024 * 1024 // 10MB
export const MAX_REFERENCE_IMAGES = 14
/** Pro and 5.5 hard-error above 10 refs (BytePlus contract). */
export const SEEDREAM_PRO_MAX_REFERENCE_IMAGES = 10
/** GPT Image 2 accepts up to 10 input images. */
export const GPT_IMAGE_2_MAX_REFERENCE_IMAGES = 10
/** Gemini 3 Pro Image accepts up to 14 reference images — but only if they are SMALL. A
 *  `generateContent` request carries its references inline, and the whole request is capped at 20MB
 *  by Google, so 14 is reachable only well under {@link MAX_REFERENCE_IMAGE_SIZE}. The byte budget,
 *  not this count, is the binding limit; `gemini-image.ts` enforces it at the provider boundary so
 *  the user gets a sized message instead of an opaque HTTP 400. */
export const NANO_BANANA_PRO_MAX_REFERENCE_IMAGES = 14
/** Gemini 3.1 Flash Image supports up to 10 object references. The Studio does not classify
 * attached images by role, so its safe universal cap uses that documented object limit. */
export const NANO_BANANA_FLASH_MAX_REFERENCE_IMAGES = 10

/** Per-model batch cap — single source of truth for route validation, UI gating, and help content.
 *  Seedream accepts a full batch. Help content MUST derive from this rather than quoting
 *  `MAX_BATCH_SIZE`, which is only the Seedream ceiling.
 *
 *  GPT Image 2 and Nano Banana Pro are capped at ONE because the route fires a batch in parallel
 *  inside a single 300s function and each of these two may spend most of that budget on one image.
 *  A batch that overruns `maxDuration` is not a slow batch: the function is killed, the per-row
 *  catch never runs, the rows stay `processing` forever with the credits kept (there is no reaper
 *  for `ai_image_generations`), and the route's own concurrency guard then rejects every later
 *  request from that user with a 429 permanently. Two `gpt-image-2` rows are stranded in prod this
 *  way today. Raising either cap requires a reaper first, not a faster model. */
export function maxBatchFor(model: ImageModelId): number {
  return isGptImageModelId(model) || model === 'nano-banana-pro' || model === 'nano-banana-flash'
    ? 1
    : MAX_BATCH_SIZE
}

/** Per-model reference-image cap — single source of truth for route validation and UI gating.
 *  Seedream 5.0 accepts 14; Pro and 5.5 hard-error above 10 (BytePlus contract); GPT is sliced server-side at 10. */
export function maxReferenceImagesFor(model: ImageModelId): number {
  if (model === 'seedream-pro' || model === 'seedream-5-5') return SEEDREAM_PRO_MAX_REFERENCE_IMAGES
  if (isGptImageModelId(model)) return GPT_IMAGE_2_MAX_REFERENCE_IMAGES
  if (model === 'nano-banana-pro') return NANO_BANANA_PRO_MAX_REFERENCE_IMAGES
  if (model === 'nano-banana-flash') return NANO_BANANA_FLASH_MAX_REFERENCE_IMAGES
  return MAX_REFERENCE_IMAGES
}

/** User-facing message when attached references exceed the selected model's cap.
 *  Shared by the route's 400 and the studio's Generate-gate warning so the copy can't drift. */
export function overCapMessage(model: ImageModelId, referenceCount: number): string {
  const max = maxReferenceImagesFor(model)
  return `${AI_IMAGE_MODELS[model].label} supports up to ${max} reference images — remove ${referenceCount - max} to continue`
}
export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const STORAGE_BUCKET = 'ai-generated-images'

/**
 * Parse reference_image_url column which may contain:
 * - A plain URL string (legacy single-reference format)
 * - A JSON-stringified array of URL strings (new multi-reference format)
 * - null/undefined (no reference)
 */
export function parseReferenceImageUrls(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter((u): u is string => typeof u === 'string')
  } catch {
    // Not JSON — treat as a single URL (legacy format)
  }
  return [raw]
}

/** SSRF allowlist for Seedream CDN hostnames */
export const ALLOWED_IMAGE_HOSTS = [
  'byteplus.com',
  'bytepluses.com',
  'volces.com',
  'byteimg.com',
  'bytetos.com',
  // Project-specific Supabase hostname — extracted at startup
  ...(process.env.NEXT_PUBLIC_SUPABASE_URL
    ? [new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname]
    : []),
]

export function isAllowedImageHost(url: string): boolean {
  try {
    const hostname = new URL(url).hostname
    return ALLOWED_IMAGE_HOSTS.some(
      allowed => hostname === allowed || hostname.endsWith(`.${allowed}`)
    )
  } catch {
    return false
  }
}

/** BytePlus CDN hosts only — excludes Supabase hostname.
 *  Use for frame URL validation where user-scoped Supabase paths are checked separately. */
const BYTEPLUS_CDN_HOSTS = [
  'byteplus.com',
  'bytepluses.com',
  'volces.com',
  'byteimg.com',
  'bytetos.com',
]

export function isBytePlusCdnHost(url: string): boolean {
  try {
    const hostname = new URL(url).hostname
    return BYTEPLUS_CDN_HOSTS.some(
      allowed => hostname === allowed || hostname.endsWith(`.${allowed}`)
    )
  } catch {
    return false
  }
}
