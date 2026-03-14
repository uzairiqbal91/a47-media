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

    // AI outputs wrap actual content inside { generation_meta, content: { ... }, quality_checks }.
    // Unwrap the nested content object if present.
    const inner = typeof (content as any)?.content === 'object' && (content as any).content !== null
      ? (content as any).content
      : content as any

    // LinkedIn Post: full_text is the complete post
    if (typeof inner?.full_text === 'string') return inner.full_text

    // Direct body/text field
    if (typeof inner?.body === 'string') return inner.body
    if (typeof inner?.text === 'string') return inner.text

    const extracted: string[] = []

    // Include title if present
    if (typeof inner?.title === 'string') extracted.push(inner.title)

    // Include introduction if present (Blog Post format)
    if (typeof inner?.introduction === 'string') extracted.push(inner.introduction)

    // Extract from sections array — try multiple common field names
    const sections = inner?.sections
    if (Array.isArray(sections)) {
      for (const s of sections) {
        const heading = s?.heading || s?.title || s?.header
        const body = s?.body || s?.text || s?.content
        const part = [heading, typeof body === 'string' ? body : null].filter(Boolean).join('\n')
        if (part) extracted.push(part)
      }
    }

    // Include conclusion if present (Blog Post format)
    if (typeof inner?.conclusion === 'string') extracted.push(inner.conclusion)

    if (extracted.length) return extracted.join('\n\n')

    // Never fall back to JSON.stringify — raw JSON is not valid post text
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
