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
  // WordPress is a text/CMS target only: video/image outputs have no publishable body
  // (the publish route requires text), so it belongs on `text` alone — not video/image.
  video: ['youtube', 'tiktok', 'facebook', 'x', 'instagram'],
  text: ['linkedin', 'x', 'wordpress'],
  image: ['facebook', 'x', 'instagram', 'linkedin'],
  carousel: ['instagram', 'facebook', 'linkedin'],
}

import type { ContentOutputDetails } from '@/types/content-output'
import { markdownToPlainText } from './markdown-to-plain-text'
import { isFormatSentinel } from '@/lib/content/article-body'
import {
  isBlogPostOutput,
  isLinkedInPostOutput,
  isNewsletterOutput,
  isTweetThreadOutput,
} from '@/types/text-content'

/** @deprecated Use ContentOutputDetails from @/types/content-output instead. */
export type ContentOutputDetailsLike = Pick<
  ContentOutputDetails,
  'content' | 'carousel_copy' | 'video_status' | 'video_url' | 'infographic_image' | 'generated_image_urls'
>

/**
 * Extract best available text from content_output (content body/sections or carousel slide text).
 * Used for LinkedIn default text, Copy button, and hasText capability.
 */
export function extractBestText(details: ContentOutputDetailsLike | null | undefined): string {
  if (!details) return ''

  // ENG-179 R9: a graphic's post text is its caption. The picture carries the message and `content`
  // is only the `'INFOGRAPHIC_FORMAT'` discriminator, so without this the composer, the Copy button
  // and the .txt download all pre-filled that literal marker — and the caption this change exists to
  // produce reached the feed card and the detail panel but never the thing that actually publishes.
  const graphicCaption = details.infographic_image?.caption
  if (typeof graphicCaption === 'string' && graphicCaption.trim()) return graphicCaption

  const content = details.content
  // A bare format marker is a discriminator, never prose. Falling through lets a carousel reach its
  // assembled slide text below instead of returning `'CAROUSEL_FORMAT'`.
  if (content && !isFormatSentinel(content)) {
    if (typeof content === 'string') return content

    // Use type guards to safely extract text from known AI output formats.
    // Each format wraps content inside { generation_meta, content: { ... }, quality_checks }.
    if (isLinkedInPostOutput(content)) {
      return content.content.full_text
    }

    if (isBlogPostOutput(content)) {
      return [
        content.content.title,
        content.content.introduction,
        ...content.content.sections.map((s) => `${s.heading}\n${s.body}`),
        content.content.conclusion,
      ].join('\n\n')
    }

    if (isNewsletterOutput(content)) {
      return [
        content.content.greeting,
        content.content.introduction,
        ...content.content.sections.map((s) => `${s.heading}\n${s.body}`),
        content.content.sign_off,
        content.content.sources_footer?.trim(),
      ].join('\n\n')
    }

    if (isTweetThreadOutput(content)) {
      return Array.from(content.content.tweets)
        .sort((a, b) => a.position - b.position)
        .map((t) => t.text)
        .concat(content.content.sources_footer?.trim() || [])
        .join('\n\n')
    }

    // Fallback for unrecognised structured content — duck-type common fields.
    // `body` here is the generic text prompt's MARKDOWN string, and this text
    // goes straight to a LinkedIn/X composer, the clipboard, and a .txt
    // download — none of which render markdown. Flatten it, or the post ships
    // literal "##" and "**". The structured branches above are already plain.
    const inner = typeof (content as Record<string, unknown>)?.content === 'object'
      && (content as Record<string, unknown>).content !== null
      ? (content as Record<string, unknown>).content as Record<string, unknown>
      : content as Record<string, unknown>

    if (typeof inner?.full_text === 'string') return inner.full_text
    if (typeof inner?.body === 'string') return markdownToPlainText(inner.body)
    if (typeof inner?.text === 'string') return inner.text as string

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
