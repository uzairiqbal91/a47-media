/**
 * Single source of truth for "content_output → postable platforms".
 * Capabilities are derived from the content_output row; platform availability
 * is determined by PLATFORM_CONTENT_MATRIX + capabilities.
 */

export type PostContentKind = 'video' | 'text' | 'image' | 'carousel'

export interface ContentOutputCapabilities {
  hasVideo: boolean
  hasText: boolean
  hasImage: boolean
  hasCarousel: boolean
}

/** Which platforms support each content kind. Used by getPostablePlatforms(). */
export const PLATFORM_CONTENT_MATRIX: Record<PostContentKind, string[]> = {
  video: ['youtube', 'tiktok', 'facebook', 'x', 'instagram'],
  text: ['linkedin', 'x'],
  image: ['facebook', 'x', 'instagram', 'linkedin'],
  carousel: ['instagram', 'facebook', 'linkedin'],
}

/** Minimal shape accepted by getCapabilities and extractBestText (content_output fields). */
export interface ContentOutputDetailsLike {
  content?: unknown
  carousel_copy?: { slides?: Array<{ content?: Record<string, unknown> }> } | null
  video_status?: 'processing' | 'completed' | 'failed' | null
  video_url?: string | null
  infographic_image?: { image_url?: string } | null
  generated_image_urls?: string[] | null
}

/**
 * Extract best available text from content_output (content body/sections or carousel slide text).
 * Used for LinkedIn default text, Copy button, and hasText capability.
 */
export function extractBestText(details: ContentOutputDetailsLike | null | undefined): string {
  if (!details) return ''

  const content = details.content
  if (content) {
    if (typeof content === 'string') return content
    if (typeof (content as any)?.body === 'string') return (content as any).body
    if (typeof (content as any)?.text === 'string') return (content as any).text
    const sections = (content as any)?.sections
    if (Array.isArray(sections)) {
      const parts = sections
        .map((s: any) => [s?.heading, s?.body].filter(Boolean).join('\n'))
        .filter(Boolean)
      if (parts.length) return parts.join('\n\n')
    }
    return JSON.stringify(content, null, 2)
  }

  const slides = details.carousel_copy?.slides
  if (Array.isArray(slides) && slides.length > 0) {
    const parts: string[] = []
    for (const slide of slides) {
      const c = slide?.content
      if (c && typeof c === 'object') {
        const texts = Object.values(c).filter((v): v is string => typeof v === 'string')
        if (texts.length) parts.push(texts.join(' '))
      }
    }
    if (parts.length) return parts.join('\n\n')
  }

  return ''
}

/**
 * Derive post capabilities from a content_output row (or details-like object).
 * Does not depend on run format; only on the actual fields present.
 */
export function getCapabilities(details: ContentOutputDetailsLike | null | undefined): ContentOutputCapabilities {
  if (!details) {
    return { hasVideo: false, hasText: false, hasImage: false, hasCarousel: false }
  }

  const hasVideo =
    details.video_status === 'completed' && !!details.video_url

  const text = extractBestText(details)
  const hasText = text.trim().length > 0

  const hasImage = !!(details.infographic_image?.image_url)

  const urls = details.generated_image_urls
  const hasCarousel = Array.isArray(urls) && urls.length >= 2

  return { hasVideo, hasText, hasImage, hasCarousel }
}

/**
 * Return list of platforms this output can be posted to based on capabilities.
 * Uses PLATFORM_CONTENT_MATRIX; each true capability adds its platforms (deduped).
 */
export function getPostablePlatforms(caps: ContentOutputCapabilities): string[] {
  const set = new Set<string>()
  if (caps.hasVideo) PLATFORM_CONTENT_MATRIX.video.forEach((p) => set.add(p))
  if (caps.hasText) PLATFORM_CONTENT_MATRIX.text.forEach((p) => set.add(p))
  if (caps.hasImage) PLATFORM_CONTENT_MATRIX.image.forEach((p) => set.add(p))
  if (caps.hasCarousel) PLATFORM_CONTENT_MATRIX.carousel.forEach((p) => set.add(p))
  return Array.from(set)
}

export function canPostTo(platform: string, caps: ContentOutputCapabilities): boolean {
  return getPostablePlatforms(caps).includes(platform)
}
