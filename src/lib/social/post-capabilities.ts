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
import { isMadeVideoKind } from '@/lib/content/agent-media-kinds'
import {
  isBlogPostOutput,
  isLinkedInPostOutput,
  isNewsletterOutput,
  isTweetThreadOutput,
} from '@/types/text-content'

/** @deprecated Use ContentOutputDetails from @/types/content-output instead. */
export type ContentOutputDetailsLike = Pick<
  ContentOutputDetails,
  'content' | 'carousel_copy' | 'video_status' | 'video_url' | 'generated_image_urls'
>

/**
 * Extract best available text from content_output (content body/sections or carousel slide text).
 * Used for LinkedIn default text, Copy button, and hasText capability.
 */
export function extractBestText(details: ContentOutputDetailsLike | null | undefined): string {
  if (!details) return ''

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
 * The caption the publish composer opens with (the detail route's `defaultText`).
 *
 * ENG-1214 — a video we made (a reposted clip, a slideshow, a video carousel) keeps the caption it
 * posts with on `content.text`, the field the publisher reads first (`extractCaption`): for a video
 * carousel that is the source carousel's caption, its photo credits, then one "🎥 @creator" line
 * per video creator (ENG-1038). A video carousel also carries its source carousel's
 * `carousel_copy`, whose caption has NO creator credit, so reading that first opened the composer
 * without the credit and posted it uncredited.
 *
 * Every other piece: the authored carousel/graphic caption, else the assembled text. Truthiness,
 * not `??`: an empty-string carousel caption falls through to the assembled slide text.
 */
export function composerDefaultText(details: ContentOutputDetailsLike | null | undefined): string {
  if (!details) return ''
  return postCaption(details) || extractBestText(details)
}

/**
 * The caption a piece posts with, when it has one: a made video's `content.text` (creator credits
 * included), else the authored carousel/graphic caption. '' for a written piece, whose text IS the
 * post. ENG-1223 — the chat's `list_content_feed` reads this too, so the agent quotes the same
 * caption the Post dialog opens with.
 */
export function postCaption(details: Pick<ContentOutputDetailsLike, 'content' | 'carousel_copy'> | null | undefined): string {
  if (!details) return ''
  const content = details.content as { kind?: unknown; text?: unknown } | null | undefined
  if (content && typeof content === 'object' && isMadeVideoKind(content.kind)
    && typeof content.text === 'string' && content.text.trim()) {
    return content.text
  }
  const caption = details.carousel_copy?.caption
  if (typeof caption === 'string' && caption.trim()) return caption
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

  const urls = details.generated_image_urls
  // One generated picture is a single image (a 1-slide carousel); two or more are a carousel.
  const hasImage = Array.isArray(urls) && urls.length === 1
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
