/**
 * AI Image Generator — model configuration & types
 * Shared between frontend (form options) and backend (validation + API calls).
 */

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
export type ImageModelId = 'seedream' | 'seedream-pro' | 'gpt-image-2'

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
  'gpt-image-2': {
    label: 'GPT Image 2',
    provider: 'OpenAI',
    description: 'Multiple quality tiers. Strong prompt following.',
  },
}

export const VALID_MODELS = ['seedream', 'seedream-pro', 'gpt-image-2'] as const
export const VALID_GPT_QUALITIES = ['low', 'medium', 'high'] as const
export const VALID_GPT_SIZES = ['1:1', '9:16', '16:9'] as const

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
  reference_image_url?: string | null
  batch_id?: string | null
  error_message?: string | null
  deleted_at?: string | null
  created_at: string
  updated_at: string
  /** Present only in the unified Creative archive. */
  sourceLabel?: string
}

export const SEEDREAM_MODEL = 'seedream-5-0-260128'
export const SEEDREAM_PRO_MODEL = 'dola-seedream-5-0-pro-260628'
export const SEEDREAM_ENDPOINT = 'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations'
export const MAX_PROMPT_LENGTH = 1000
export const MAX_NEGATIVE_PROMPT_LENGTH = 500
export const MAX_BATCH_SIZE = 4
/** Credits charged per generated image, model-independent. Single source of truth for the
 *  route's deduction and for help content, which must never hand-copy a price. */
export const IMAGE_CREDITS_PER_IMAGE = 1
export const MAX_REFERENCE_IMAGE_SIZE = 10 * 1024 * 1024 // 10MB
export const MAX_REFERENCE_IMAGES = 14
/** Pro hard-errors above 10 refs (BytePlus contract). */
export const SEEDREAM_PRO_MAX_REFERENCE_IMAGES = 10
/** GPT Image 2 accepts up to 10 input images. */
export const GPT_IMAGE_2_MAX_REFERENCE_IMAGES = 10

/** Per-model batch cap — single source of truth for route validation, UI gating, and help content.
 *  GPT Image 2 returns one image per request; Seedream accepts a full batch. Help content MUST
 *  derive from this rather than quoting `MAX_BATCH_SIZE`, which is only the Seedream ceiling. */
export function maxBatchFor(model: ImageModelId): number {
  return model === 'gpt-image-2' ? 1 : MAX_BATCH_SIZE
}

/** Per-model reference-image cap — single source of truth for route validation and UI gating.
 *  Seedream 5.0 accepts 14; Pro hard-errors above 10 (BytePlus contract); GPT is sliced server-side at 10. */
export function maxReferenceImagesFor(model: ImageModelId): number {
  if (model === 'seedream-pro') return SEEDREAM_PRO_MAX_REFERENCE_IMAGES
  if (model === 'gpt-image-2') return GPT_IMAGE_2_MAX_REFERENCE_IMAGES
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
