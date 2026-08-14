import type { ContentOutputDetails } from '@/types/content-output'
import {
  isBlogPostOutput,
  isNewsletterOutput,
  isLinkedInPostOutput,
  isTweetThreadOutput,
} from '@/types/text-content'

/** WordPress-ready fields derived from a content_output row. */
export interface WordPressContent {
  title: string
  /** Markdown body (converted to HTML at publish time). */
  markdown: string
  excerpt?: string
  tags: string[]
}

/**
 * Pick the best featured-image URL from a content_output row. Prefers the hero
 * image (only when generation finished), then an infographic, then the first
 * generated image. Returns null when there is nothing usable.
 */
export function extractWordPressImageUrl(
  details: ContentOutputDetails | null | undefined,
): string | null {
  if (!details) return null
  const hero = details.hero_image
  if (hero?.image_url && (!hero.status || hero.status === 'completed')) {
    return hero.image_url
  }
  if (details.infographic_image?.image_url) return details.infographic_image.image_url
  const generated = details.generated_image_urls
  if (Array.isArray(generated) && typeof generated[0] === 'string' && generated[0]) {
    return generated[0]
  }
  return null
}

/**
 * Turn a content_output row into a title + markdown body suitable for a
 * WordPress post. Blog-post and newsletter outputs reconstruct their sections as
 * markdown headings; other structured/markdown outputs fall back to their body
 * text with the article title as the post title.
 */
export function extractWordPressContent(
  details: ContentOutputDetails | null | undefined,
  fallbackTitle?: string | null,
): WordPressContent | null {
  if (!details) return null
  const content = details.content

  if (content && typeof content === 'object') {
    if (isBlogPostOutput(content)) {
      const c = content.content
      const markdown = [
        c.introduction,
        ...c.sections.map((s) => `## ${s.heading}\n\n${s.body}`),
        c.conclusion,
      ]
        .filter(Boolean)
        .join('\n\n')
      return {
        title: c.title || fallbackTitle || 'Untitled',
        markdown,
        excerpt: c.meta_description || undefined,
        tags: Array.isArray(c.tags) ? c.tags.filter(Boolean) : [],
      }
    }

    if (isNewsletterOutput(content)) {
      const c = content.content
      const markdown = [
        c.greeting,
        c.introduction,
        ...c.sections.map((s) => `## ${s.heading}\n\n${s.body}`),
        c.sign_off,
        c.sources_footer?.trim(),
      ]
        .filter(Boolean)
        .join('\n\n')
      return {
        title: c.subject_line || fallbackTitle || 'Newsletter',
        markdown,
        excerpt: c.preview_text || undefined,
        tags: [],
      }
    }

    if (isLinkedInPostOutput(content)) {
      return {
        title: fallbackTitle || 'Post',
        markdown: content.content.full_text,
        tags: [],
      }
    }

    if (isTweetThreadOutput(content)) {
      const c = content.content
      const markdown = [
        ...Array.from(c.tweets)
          .sort((a, b) => a.position - b.position)
          .map((tweet) => tweet.text),
        c.sources_footer?.trim(),
      ].filter(Boolean).join('\n\n')
      return {
        title: c.thread_hook || fallbackTitle || 'Thread',
        markdown,
        tags: [],
      }
    }

    // Generic structured content — duck-type a markdown/text body.
    const inner =
      typeof (content as Record<string, unknown>)?.content === 'object' &&
      (content as Record<string, unknown>).content !== null
        ? ((content as Record<string, unknown>).content as Record<string, unknown>)
        : (content as Record<string, unknown>)

    const body =
      (typeof inner?.body === 'string' && inner.body) ||
      (typeof inner?.full_text === 'string' && inner.full_text) ||
      (typeof inner?.text === 'string' && inner.text) ||
      ''
    if (body) {
      const innerTitle = typeof inner?.title === 'string' ? inner.title : ''
      return {
        title: innerTitle || fallbackTitle || 'Untitled',
        markdown: body,
        tags: [],
      }
    }
  }

  // Plain-string content.
  if (typeof content === 'string' && content.trim()) {
    return { title: fallbackTitle || 'Untitled', markdown: content, tags: [] }
  }

  return null
}
