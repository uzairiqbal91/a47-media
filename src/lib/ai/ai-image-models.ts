/**
 * AI Image Generator — model configuration & types
 * Shared between frontend (form options) and backend (validation + API calls).
 */

export type ImageSize = '2K'
export type ImageStatus = 'pending' | 'processing' | 'completed' | 'failed'

export const IMAGE_SIZE_LABELS: Record<ImageSize, string> = {
  '2K': '2K',
}

export const IMAGE_SIZES: ImageSize[] = ['2K']

export const VALID_SIZES = new Set<string>(IMAGE_SIZES)

export interface AiImageGeneration {
  id: string
  publisher_id: string
  prompt: string
  negative_prompt?: string | null
  size: ImageSize
  status: ImageStatus
  image_url?: string | null
  reference_image_url?: string | null
  batch_id?: string | null
  error_message?: string | null
  deleted_at?: string | null
  created_at: string
  updated_at: string
}

export const SEEDREAM_MODEL = 'seedream-5-0-260128'
export const SEEDREAM_ENDPOINT = 'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations'
export const MAX_PROMPT_LENGTH = 1000
export const MAX_NEGATIVE_PROMPT_LENGTH = 500
export const MAX_BATCH_SIZE = 4
export const MAX_REFERENCE_IMAGE_SIZE = 10 * 1024 * 1024 // 10MB
export const MAX_REFERENCE_IMAGES = 14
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
