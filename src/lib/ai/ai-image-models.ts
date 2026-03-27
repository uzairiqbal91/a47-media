/**
 * AI Image Generator — model configuration & types
 * Shared between frontend (form options) and backend (validation + API calls).
 */

export type ImageSize = '1024x1024' | '1440x720' | '720x1440' | '2K'
export type ImageStatus = 'pending' | 'processing' | 'completed' | 'failed'

export const IMAGE_SIZE_LABELS: Record<ImageSize, string> = {
  '1024x1024': 'Square',
  '1440x720': 'Landscape',
  '720x1440': 'Portrait',
  '2K': '2K',
}

export const IMAGE_SIZES: ImageSize[] = ['1024x1024', '1440x720', '720x1440', '2K']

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

export const SEEDREAM_MODEL = 'ep-20260327150625-hdf7h'
export const SEEDREAM_ENDPOINT = 'https://ark.ap-southeast.bytepluses.com/api/v3/images/generations'
export const MAX_DAILY_GENERATIONS = parseInt(process.env.MAX_DAILY_GENERATIONS || '20', 10)
export const MAX_PROMPT_LENGTH = 1000
export const MAX_NEGATIVE_PROMPT_LENGTH = 500
export const MAX_BATCH_SIZE = 4
export const MAX_REFERENCE_IMAGE_SIZE = 10 * 1024 * 1024 // 10MB
export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const STORAGE_BUCKET = 'ai-generated-images'

/** SSRF allowlist for Seedream CDN hostnames */
export const ALLOWED_IMAGE_HOSTS = [
  'byteplus.com',
  'bytepluses.com',
  'volces.com',
  'byteimg.com',
  'bytetos.com',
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
