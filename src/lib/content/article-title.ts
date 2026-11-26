import { AGENT_MEDIA_CONTENT_KIND, isMadeVideoKind } from './agent-media-kinds'

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function generatedContentTitles(content: unknown): string[] {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return []

  const root = content as Record<string, unknown>
  const nested = root.content && typeof root.content === 'object' && !Array.isArray(root.content)
    ? root.content as Record<string, unknown>
    : null

  return [...new Set(
    [root.title, nested?.title]
      .map(nonEmptyString)
      .filter((title): title is string => title !== null),
  )]
}

export function generatedContentTitle(content: unknown): string | null {
  return generatedContentTitles(content)[0] ?? null
}

export function protectedTopicFromRunMetadata(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const generationContext = (metadata as Record<string, unknown>).generation_context
  if (!generationContext || typeof generationContext !== 'object' || Array.isArray(generationContext)) {
    return null
  }
  return nonEmptyString((generationContext as Record<string, unknown>).protectedTopic)
}

export function resolveArticleTextTitle(input: {
  modality: string | null
  generatedTitle?: unknown
  protectedTopic?: unknown
  sourceTitle?: string | null
}): string {
  const generatedTitle = nonEmptyString(input.generatedTitle)
  const protectedTopic = nonEmptyString(input.protectedTopic)
  const sourceTitle = nonEmptyString(input.sourceTitle)

  if (input.modality?.trim().toLowerCase() === 'text') {
    return generatedTitle ?? protectedTopic ?? sourceTitle ?? 'Untitled'
  }

  return sourceTitle ?? 'Untitled'
}

/**
 * Cover headline written on the first slide. Daily-routine carousels store
 * `content: 'CAROUSEL_FORMAT'` and often have no `news.title`, so the feed
 * otherwise labels them Untitled — the name nobody searches for.
 */
export function carouselCoverHeadline(carouselCopy: unknown): string | null {
  if (!carouselCopy || typeof carouselCopy !== 'object' || Array.isArray(carouselCopy)) return null
  const slides = (carouselCopy as { slides?: unknown }).slides
  if (!Array.isArray(slides) || slides.length === 0) return null
  const first = slides[0]
  if (!first || typeof first !== 'object' || Array.isArray(first)) return null

  const headlineOf = (block: unknown): string | null => {
    if (!block || typeof block !== 'object' || Array.isArray(block)) return null
    return nonEmptyString((block as { headline?: unknown }).headline)
  }

  const slide = first as { source_content?: unknown; content?: unknown }
  return headlineOf(slide.source_content) ?? headlineOf(slide.content)
}

/**
 * ENG-535 / ENG-1222 — a video we MADE (clip reel, slideshow, video carousel) has no `news` row and
 * carries its headline on `content.title` (and `content.headline`). The feed card and the piece
 * panel both name it from here, so the card can no longer say "Untitled" while the panel shows the
 * headline. Nested `content.content.title` is still ignored (writer scaffolding).
 */
export function madeVideoTitle(content: unknown): string | null {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return null
  const root = content as { kind?: unknown; title?: unknown; headline?: unknown; pages?: unknown }
  if (!isMadeVideoKind(root.kind)) return null
  // ENG-1271 — a style-matched video is named by its first page (its cover, or a reel's one page).
  const firstPage = Array.isArray(root.pages) ? (root.pages[0] as { headline?: unknown } | undefined) : undefined
  return nonEmptyString(root.title) ?? nonEmptyString(root.headline) ?? nonEmptyString(firstPage?.headline)
}

/**
 * ENG-2423 — brand ad / story videos filed through the media bridge store their card name on
 * `content.title` with `kind: agent_media`. Unlike writer scaffolding nested under `content.content`,
 * this root title is the piece name (episode title, ad title).
 */
export function agentMediaTitle(content: unknown): string | null {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return null
  const root = content as { kind?: unknown; title?: unknown }
  if (root.kind !== AGENT_MEDIA_CONTENT_KIND) return null
  return nonEmptyString(root.title)
}

/**
 * What a Library / detail card should say for a non-text piece.
 *
 * Does not use a nested `content.content.title`: that is writer scaffolding, and
 * `resolveArticleTextTitle` plus the feed/detail Untitled tests keep it off
 * those surfaces. Slide copy, agent-media titles, and the run's protected topic are the piece.
 */
export function resolveNonTextPieceTitle(input: {
  reelTitle?: string | null
  sourceTitle?: string | null
  carouselCopy?: unknown
  protectedTopic?: string | null
  /** When set, used for agent_media cards (story/ad videos) that have no news row. */
  content?: unknown
}): string {
  return (
    nonEmptyString(input.reelTitle) ??
    agentMediaTitle(input.content) ??
    nonEmptyString(input.sourceTitle) ??
    carouselCoverHeadline(input.carouselCopy) ??
    nonEmptyString(input.protectedTopic) ??
    'Untitled'
  )
}
