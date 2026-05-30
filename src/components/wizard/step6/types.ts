import type { AudioFileMetadata, HeroImageMetadata } from '@/types/database'

/** Lightweight shape of a content_outputs row used for version switching */
export interface ContentOutputRow {
  id: string
  version_number: number
  is_current: boolean
  created_at: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  content: Record<string, any> | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  carousel_structure?: Record<string, any> | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  carousel_copy?: Record<string, any> | null
  generated_image_urls?: string[] | null
  infographic_image?: { image_url: string; [key: string]: unknown } | null
  audio_file?: AudioFileMetadata | null
  hero_image?: HeroImageMetadata | null
}
