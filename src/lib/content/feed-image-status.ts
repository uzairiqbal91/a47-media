/**
 * The contract shared by the feed's image-status poll and the route that answers it (ENG-429).
 *
 * Both numbers lived as duplicate literals, bound only by a comment in each file — and the drift
 * they invite is not hypothetical: review round 2 found exactly it. The client sent every pending
 * id while the route answered about the first 50, so the surplus were never in the reply, never
 * marked landed, and ticked their attempt budget to exhaustion on every poll. A shared constant
 * makes the two sides move together or not at all.
 *
 * Deliberately free of server-only imports so a client component can read it.
 */
export const IMAGE_STATUS_MAX_IDS = 50

/**
 * Named for WHAT IT CHECKS, not where it is used: it also validates the `workspace_id`, which is
 * the route's authorization boundary, and a predicate called `isFeedItemId` guarding that read said
 * something untrue at the one call site where the name matters most (review round 8, finding 9).
 *
 * Ids reach the route as a query string and go straight into a PostgREST `.in('id', …)`. One
 * malformed value makes Postgres reject the WHOLE batch (`22P02 invalid input syntax for type
 * uuid`), which the client sees as a 500 and silently retries — so every carousel in that batch
 * burns its full budget and stays blank, the exact symptom this work removes, with no signal.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: string): boolean {
  return UUID.test(value)
}

/**
 * What the poll learns about one piece once its pictures exist.
 *
 * `thumbnailUrl` is NULLABLE, and the distinction matters: the entry's existence means the slides
 * landed (so stop watching), while the URL means a picture can be drawn. Collapsing the two made a
 * row with slides but no readable URL poll forever (review round 7, finding 3).
 */
export interface FeedImageStatus {
  thumbnailUrl: string | null
  reviewStatus: string
  rejectionReason: string | null
  reviewedAt: string | null
  reviewedBy: string | null
}

/**
 * What the RECORD says is happening to a carousel's pictures — ENG-475.
 *
 * The feed used to infer this from `hasCarousel && !hasImages` plus a wall clock, which cannot tell
 * a slow render from a dead one: both are "a carousel with no images", so both were polled for ten
 * minutes and then left as an identical grey card. `content_render_variants.status` has recorded the
 * answer for this exact row all along.
 *
 * `unknown` is the honest fourth value and is NOT a synonym for `failed`. A row can legitimately have
 * no variants — every carousel predating the table, and the window between the content row landing
 * and the first variant being written. Those keep the old bounded heuristic, because "no record" is
 * the one case where guessing is still all we have.
 */
export type FeedRenderState = 'rendering' | 'ready' | 'failed' | 'unknown'

export interface FeedRenderStatus {
  state: FeedRenderState
  /** Slides with a picture so far. Drives "3 of 5" rather than an unquantified spinner. */
  renderedSlides: number
  /** Declared slide count when the structure carries one; null when it does not. */
  expectedSlides: number | null
}

/** The variant fields this derivation reads. Deliberately structural, so both sides can build one. */
export interface FeedRenderVariantFacts {
  status: string
  imageCount: number
}

/**
 * Collapse a row's variants into one state.
 *
 * Order matters and is not arbitrary:
 *   1. Any variant carrying images is READY. A selected variant is the piece; a later failed retry
 *      beside it does not un-render pictures the operator can already see.
 *   2. Otherwise an in-flight variant is RENDERING, so an attempt genuinely working outranks a
 *      sibling that already gave up.
 *   3. Otherwise, variants that all failed is FAILED — the state that must never read as "slow".
 *   4. No variants at all is UNKNOWN.
 */
export function deriveFeedRenderState(
  variants: readonly FeedRenderVariantFacts[],
  expectedSlides: number | null = null,
): FeedRenderStatus {
  const renderedSlides = variants.reduce((most, v) => Math.max(most, v.imageCount), 0)
  const base = { renderedSlides, expectedSlides }

  if (variants.length === 0) return { ...base, state: 'unknown' }
  if (renderedSlides > 0) return { ...base, state: 'ready' }
  if (variants.some((v) => v.status === 'queued' || v.status === 'rendering')) {
    return { ...base, state: 'rendering' }
  }
  // `pass`/`needs_review` carrying no images is still a failure to the only person who matters:
  // there is no picture. Calling it anything softer is how 14% of carousels stayed invisible.
  return { ...base, state: 'failed' }
}

/**
 * The ONE thumbnail priority chain, shared by the feed route and the image-status poll.
 *
 * These were two copies, and they had already diverged — the poll reproduced three arms and dropped
 * the fourth. The docblock on the poll called the chain load-bearing ("a poll and a reload cannot
 * paint different pictures on one card") while nothing enforced it, which is the same shape as the
 * duplicate id caps above: an invariant asserted in prose and checked nowhere (review round 7).
 *
 * `sourceImageUrl` is the scraped article image, which only the feed route can supply — it joins
 * `news`, the poll does not. Omitted, the chain is the poll's; passed, it is the feed's. The arm is
 * unreachable whenever a slide exists, which is the only case the poll answers about at all.
 */
export function resolveFeedThumbnailUrl(input: {
  generatedImageUrls: unknown
  infographicImage: unknown
  heroImage: unknown
  sourceImageUrl?: string | null
}): string | null {
  const infographic = input.infographicImage as { image_url?: string } | null
  const hero = input.heroImage as { status?: string; image_url?: string } | null
  const urls = Array.isArray(input.generatedImageUrls) ? input.generatedImageUrls : []
  // The FIRST USABLE slide, not `urls[0]`. A position-aligned array with a withheld first slide
  // (`['', 'https://…/slide-2.png']`) made `urls[0]` falsy, so the chain fell through to a hero or
  // the source photo and painted the wrong picture here — and in the poll, where readiness was
  // gated on this value, it painted no picture at all and polled its whole budget out.
  const slide = urls.find((url): url is string => typeof url === 'string' && url.length > 0)
  return (
    infographic?.image_url ||
    slide ||
    (hero?.status === 'completed' ? hero?.image_url : null) ||
    input.sourceImageUrl ||
    null
  )
}
