/**
 * ENG-1225 — a slideshow made from a carousel posts with THAT carousel's caption.
 *
 * A carousel keeps its post caption on `carousel_copy.caption` (its `content` is the bare
 * `'CAROUSEL_FORMAT'` marker). The slideshow maker read `content.caption`, found nothing and fell
 * back to the first slide's headline, so the Publish box and the headless publisher both offered
 * only the headline (production, 10 Oct, d690ea19).
 *
 * The caption is now written onto the slideshow at creation (`slideshowCaption`). A slideshow made
 * before that still carries the headline-only caption; `withSlideshowCarouselCaption` rebuilds it
 * from its source carousel when it is read for the Publish box or for posting.
 *
 * The carousel's sources ship under the same rule as the carousel's: the slideshow keeps the
 * carousel's sources and content class, and `applyCaptionSources` appends the block at publish.
 * The web photos' credits are written into the caption here, because a slideshow has no carousel
 * copy to read them from at publish (ENG-845).
 *
 * Kept free of ffmpeg / sharp so the publisher and the detail route can import it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { SLIDESHOW_REEL_KIND } from '@/lib/content/agent-media-kinds'
import { AI_PICTURE_CAPTION_LINE, aiPictureCaptionLines, formatPhotoCreditBlock, webPhotoCreditLines } from '@/lib/content/photo-credits'

export interface SlideshowCarouselRow {
  carousel_copy: unknown
  content: unknown
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

/** The caption a carousel posts with: its authored `carousel_copy.caption`, else a stored content caption. PURE. */
export function carouselPostCaption(carousel: SlideshowCarouselRow): string {
  const copy = carousel.carousel_copy as { caption?: unknown } | null | undefined
  const content = carousel.content && typeof carousel.content === 'object'
    ? carousel.content as { caption?: unknown; text?: unknown }
    : null
  return [copy?.caption, content?.caption, content?.text].find(nonEmpty) ?? ''
}

/** The web photos' credit lines a carousel's caption ends with ('' when it used none). PURE. */
export function carouselPhotoCredits(carousel: SlideshowCarouselRow): string {
  return formatPhotoCreditBlock(webPhotoCreditLines(carousel.carousel_copy))
}

/**
 * The caption a slideshow of this carousel stores and posts with: the carousel's caption, then its
 * web photos' credits. The headline only when the carousel has no caption at all. PURE.
 *
 * ENG-1358 — then "Some images are AI-generated." once, when the carousel's slides carry a photo-style
 * AI picture: a slideshow has no carousel copy for the publisher to read it from, as with the credits.
 */
export function slideshowCaption(carousel: SlideshowCarouselRow, headline: string): string {
  const caption = carouselPostCaption(carousel) || headline
  const credits = carouselPhotoCredits(carousel)
  const withCredits = credits && !caption.includes(credits) ? `${caption.trimEnd()}\n\n${credits}` : caption
  const aiMissing = aiPictureCaptionLines(carousel.carousel_copy).filter((line) => !withCredits.includes(line))
  if (aiMissing.length === 0) return withCredits
  const trimmed = withCredits.trimEnd()
  return `${trimmed}${credits && trimmed.endsWith(credits) ? '\n' : '\n\n'}${aiMissing.join('\n')}`
}

type SlideshowContent = { kind?: unknown; slideshow_of?: unknown; text?: unknown; headline?: unknown }

/**
 * A slideshow saved before ENG-1225: its caption is its headline (plus any photo credits written
 * under it). A caption that says anything else was not the old default, so it is never replaced. PURE.
 */
export function hasHeadlineOnlySlideshowCaption(content: unknown): boolean {
  if (!content || typeof content !== 'object') return false
  const c = content as SlideshowContent
  if (c.kind !== SLIDESHOW_REEL_KIND || !nonEmpty(c.slideshow_of)) return false
  if (!nonEmpty(c.headline)) return false
  const text = typeof c.text === 'string' ? c.text.trim() : ''
  if (!text) return true
  const headline = c.headline.trim()
  if (text === headline) return true
  if (!text.startsWith(headline)) return false
  const rest = text.slice(headline.length)
  if (!/^\s*\n\s*\n/.test(rest)) return false
  // What follows the headline is only credit lines ("Photo: …", "Illustration based on a photo …"),
  // and ENG-1358's AI-picture line.
  return rest.trim().split('\n').every((line) => /^(Photo:|Illustration based on a photo)/.test(line.trim()) || line.trim() === AI_PICTURE_CAPTION_LINE)
}

/**
 * A slideshow saved with its headline as its caption, read with its carousel's caption instead.
 * Anything else is returned untouched. Never throws: an unreadable carousel leaves the piece as it is.
 */
export async function withSlideshowCarouselCaption<T extends { content?: unknown; client_workspace_id?: string | null }>(
  service: SupabaseClient,
  output: T,
): Promise<T> {
  if (!hasHeadlineOnlySlideshowCaption(output.content)) return output
  // The carousel must be the same client's. Every slideshow is made inside a workspace, so a row
  // without one is not a real slideshow and is never read across clients.
  if (!output.client_workspace_id) return output
  const content = output.content as SlideshowContent & Record<string, unknown>
  try {
    const { data, error } = await service
      .from('content_outputs')
      .select('carousel_copy, content')
      .eq('id', content.slideshow_of as string)
      .eq('client_workspace_id', output.client_workspace_id)
      .maybeSingle()
    if (error || !data) return output
    const carousel = data as SlideshowCarouselRow
    if (!carouselPostCaption(carousel)) return output
    const caption = slideshowCaption(carousel, content.headline as string)
    return { ...output, content: { ...content, text: caption, caption } }
  } catch {
    return output
  }
}
