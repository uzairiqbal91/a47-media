/**
 * `content.kind` markers for agent-written media rows.
 *
 * These live here, not beside their writers, because the two sides that need them sit on opposite
 * sides of the server boundary: `media-bridge.ts` WRITES them and imports `node:crypto` and the
 * Supabase client, while `feed-image-status.ts` READS them and is deliberately free of server-only
 * imports so a client component can use it. A marker declared in the writer would drag the writer's
 * whole graph into a client bundle; a marker duplicated as a literal in the reader is two spellings
 * of one contract, which is how a feed silently stops recognising a kind.
 *
 * `media-bridge.ts` re-exports them so they stay discoverable beside the code that writes them.
 */

/** Marker so `content_outputs` written by the agent media bridge are identifiable + de-dupable. */
export const AGENT_MEDIA_CONTENT_KIND = 'agent_media'

/** Marker for the multi-scene storyboard feed item the agent creates for review (U5). */
export const AGENT_VIDEO_STORYBOARD_KIND = 'agent_video_storyboard'

/**
 * Marker for a "70/30" clip reel (ENG-535).
 *
 * A SUB-KIND, deliberately: the row's `modality` stays inside the closed `ContentModality` union as
 * `'video'` — the posting registry, the publish gate and `categoryForModality` all key off that —
 * and the kind is where the feed discriminates which sort of agent-media row it is looking at,
 * exactly as it already does for a storyboard.
 */
export const CLIP_REEL_KIND = 'clip_reel'

/**
 * ENG-1178 — a photo slideshow made from an approved carousel's photos (pans and zooms, the slides'
 * captions in the brand's reel style). A video like a clip reel, but it KEEPS its carousel's sources.
 */
export const SLIDESHOW_REEL_KIND = 'slideshow_reel'

/**
 * ENG-1179 — an Instagram carousel whose slide 1 is a reel cut to 4:5 and whose other slides are an
 * approved carousel's images. It carries a video, so a person approves it like any video we made.
 */
export const VIDEO_CAROUSEL_KIND = 'video_carousel'

/**
 * ENG-1268 (V4) — a style-matched video (ENG-1264): a reel or a multi-page carousel drawn in a brand's
 * video style kit, any page a video, a photo or text. Instagram only; approved by a person only.
 */
export const STYLED_VIDEO_KIND = 'styled_video'

export type MadeVideoKind = typeof CLIP_REEL_KIND | typeof SLIDESHOW_REEL_KIND | typeof VIDEO_CAROUSEL_KIND | typeof STYLED_VIDEO_KIND

/** A finished video we MADE (a reposted clip, a slideshow, a video carousel, a styled video): titled from `content`, posters its own still, approved by a person only. */
export function isMadeVideoKind(kind: unknown): kind is MadeVideoKind {
  return kind === CLIP_REEL_KIND || kind === SLIDESHOW_REEL_KIND || kind === VIDEO_CAROUSEL_KIND || kind === STYLED_VIDEO_KIND
}

/**
 * ENG-2202 — a brand picture's piece: a chat picture filed under a brand, posted through the normal
 * single-image publisher. Its generation id, or null for any other piece.
 */
export function brandImageGenerationId(content: unknown): string | null {
  if (!content || typeof content !== 'object') return null
  const row = content as { kind?: unknown; source_table?: unknown; source_generation_id?: unknown }
  if (row.kind !== AGENT_MEDIA_CONTENT_KIND || row.source_table !== 'ai_image_generations') return null
  return typeof row.source_generation_id === 'string' && row.source_generation_id ? row.source_generation_id : null
}

/** ENG-1268 — is this piece's `content` a style-matched video? */
export function isStyledVideoContent(content: unknown): boolean {
  return (content as { kind?: unknown } | null | undefined)?.kind === STYLED_VIDEO_KIND
}

/** ENG-1268 — a piece that posts to Instagram only: every other destination would drop its videos or pages. */
export function isInstagramOnlyVideoContent(content: unknown): boolean {
  return isVideoCarouselContent(content) || isStyledVideoContent(content)
}

/** ENG-1179 — is this piece's `content` a video carousel? */
export function isVideoCarouselContent(content: unknown): boolean {
  return (content as { kind?: unknown } | null | undefined)?.kind === VIDEO_CAROUSEL_KIND
}

/**
 * Does APPROVING this row start paid work? An approved agent-video storyboard is picked up by the
 * `agent-video-drain` cron (the same `content->>kind` predicate) and rendered scene by scene, which
 * spends credits. So approving one is not a pure review: an external (review-only) user may reject it
 * but not approve it (ENG-925).
 */
export function approvalStartsPaidRender(content: unknown): boolean {
  return (
    !!content &&
    typeof content === 'object' &&
    (content as { kind?: unknown }).kind === AGENT_VIDEO_STORYBOARD_KIND
  )
}
