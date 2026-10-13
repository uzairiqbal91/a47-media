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
import { isMadeVideoKind } from './agent-media-kinds'
import { styledVideoPoster } from './styled-video'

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

/**
 * The variant fields this derivation reads. Deliberately structural, so both sides can build one.
 *
 * `isSelected` is load-bearing and was missing from the first version, which is how this function
 * came to call a blank carousel `ready`. Observed live 2026-09-01 on `content_output 3c1f1d4b`:
 * seven slides requested, slide 1 refused by the image provider's safety filter, the other six
 * rendered — and because ONE slide failed the whole variant was marked `failed` and never selected,
 * so `generated_image_urls` stayed empty and the operator saw nothing at all.
 *
 * Six real images existed in that row. None of them were reachable. An image nobody can see is not
 * a rendered carousel, and counting it as one reproduced the exact silence this work removes.
 */
/** ENG-848 — where a rendering variant records slides finished so far (see render-paint-progress). */
export const PAINT_PROGRESS_KEY = 'paint_progress'

export interface PaintProgress {
  done: number
  total: number
}

/** Reads the progress a rendering variant carries, or null when absent or malformed. */
export function paintProgressFrom(value: unknown): PaintProgress | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { done, total } = value as { done?: unknown; total?: unknown }
  if (!Number.isInteger(done) || !Number.isInteger(total)) return null
  if ((total as number) <= 0 || (done as number) < 0) return null
  return { done: Math.min(done as number, total as number), total: total as number }
}

export interface FeedRenderVariantFacts {
  status: string
  imageCount: number
  /** Whether this variant's images are the ones the piece actually shows. */
  isSelected: boolean
  /**
   * ENG-848 — slides finished so far on a variant still rendering (`render_metadata.paint_progress`).
   * `image_urls` is written only when the whole deck is done, so without this "Drawing n/m" read 0
   * until the end.
   */
  paintedCount?: number
}

/**
 * What is known about the RUN behind the row, for the window before any variant exists.
 *
 * A carousel's row is written before its render starts, so there is a real period with no variant
 * rows at all — and it is exactly when an operator is watching hardest. Variants alone cannot speak
 * for it, so the run does.
 */
export interface FeedRenderRunFacts {
  /** The run is still working — `generating`, `awaiting_image` or `rendering`. */
  inFlight: boolean
  /** Age of the content row. Used ONLY to hold back a failure verdict, never to declare one. */
  rowAgeMs: number | null
}

/**
 * How long a variant-less row with a FINISHED run is given before it is called failed.
 *
 * A carousel run flips to `completed` and its render starts AFTERWARDS, so there is a window where
 * the run is terminal and no variant row exists yet. Declaring failure inside that window flashes a
 * false "Render failed" on a perfectly healthy carousel — a worse lie than the silence this work
 * removes, because it invites the operator to re-render something that is already working.
 *
 * FIFTEEN MINUTES, and the number is measured rather than assumed. The first version used two,
 * reasoning that the gap was "seconds"; watching a live run on 2026-09-01 showed the card go
 * rendering -> failed -> rendering as the first variant took longer than that to appear. The
 * assumption was simply wrong, and the cost of being wrong is asymmetric: too long only delays a
 * failure verdict on a piece already showing nothing, while too short actively lies about a healthy
 * one.
 *
 * Fifteen still catches what matters. The blank carousels measured on prod are hours old, not
 * minutes, and every one of them is far past this line.
 *
 * This clock does not decide whether work is happening — the run and the variants do that. It only
 * delays a NEGATIVE verdict, which is the one direction where being slow is safe.
 */
export const RENDER_FAILURE_GRACE_MS = 15 * 60 * 1000

/**
 * Collapse a row's variants — and, before any exist, its run — into one state.
 *
 * Order matters and is not arbitrary:
 *   1. Any variant carrying images is READY. A selected variant is the piece; a later failed retry
 *      beside it does not un-render pictures the operator can already see.
 *   2. Otherwise an in-flight variant is RENDERING, so an attempt genuinely working outranks a
 *      sibling that already gave up.
 *   3. Otherwise, variants that all produced nothing is FAILED — the state that must never read as
 *      "slow".
 *   4. With NO variants, the run answers: still working, or finished producing nothing.
 */
export function deriveFeedRenderState(
  variants: readonly FeedRenderVariantFacts[],
  expectedSlides: number | null = null,
  run: FeedRenderRunFacts | null = null,
  /** Images published on the content row itself — the legacy path, and what the feed draws from. */
  publishedImageCount = 0,
): FeedRenderStatus {
  // Progress counts the BEST attempt, including an unselected one: "6 of 7" is true and useful
  // while a render is working, and it is the honest number to show beside a failure too.
  const renderedSlides = Math.max(
    publishedImageCount,
    variants.reduce((most, v) => Math.max(
      most,
      v.imageCount,
      v.status === 'rendering' || v.status === 'queued' ? v.paintedCount ?? 0 : 0,
    ), 0),
  )
  const base = { renderedSlides, expectedSlides }

  if (variants.length > 0) {
    // READY means the operator can SEE pictures — published on the row, or carried by the variant
    // the piece actually shows. Not merely "images exist somewhere".
    const visible =
      publishedImageCount > 0 || variants.some((v) => v.isSelected && v.imageCount > 0)
    if (visible) return { ...base, state: 'ready' }
    if (variants.some((v) => v.status === 'queued' || v.status === 'rendering')) {
      return { ...base, state: 'rendering' }
    }
    // Every attempt is over and none of them put a picture on screen. That covers the variant that
    // reported `pass`/`needs_review` with nothing in it, AND the partial render whose six good
    // slides were discarded because a seventh was refused — from the operator's seat those are the
    // same event, and both were previously silent.
    return { ...base, state: 'failed' }
  }

  // ─── No variants yet. This is the window the first version of this function left silent ───
  //
  // It reasoned that "no record" means we know nothing, so say nothing. That was wrong for the case
  // that matters most: a carousel seconds old, its copy on screen, its pictures not started. The
  // operator is watching a card that looks finished and is not — the exact confusion this ticket is
  // about — and the run knows the answer even though no variant does.
  if (!run) return { ...base, state: 'unknown' }
  if (run.inFlight) return { ...base, state: 'rendering' }
  // The run is DONE and produced no variant at all. That is the 14.4% measured on prod 2026-09-01:
  // the render threw, the catch wrote nothing, and the run reported success anyway. Held back by the
  // grace period so the moment between run completion and the first variant insert cannot flash a
  // false failure.
  if (run.rowAgeMs !== null && run.rowAgeMs > RENDER_FAILURE_GRACE_MS) {
    return { ...base, state: 'failed' }
  }
  return { ...base, state: 'rendering' }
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
  heroImage: unknown
  sourceImageUrl?: string | null
  /**
   * ENG-535 — the row's `content` jsonb, for kinds that carry their own poster.
   *
   * A clip reel has no slides and no hero image: its picture is a frame of its own
   * video. That poster CANNOT live in `hero_image`, which is the piece's IMAGE deliverable — the
   * posting registry's single-image validators, the social post route, the WordPress featured image
   * and the detail panel all read it, so a video's poster there offers the reel as a photo post. It
   * lives on `content.thumbnail_url`, and this is where the feed learns to look for it.
   */
  content?: unknown
}): string | null {
  const hero = input.heroImage as { status?: string; image_url?: string } | null
  const urls = Array.isArray(input.generatedImageUrls) ? input.generatedImageUrls : []
  // The FIRST USABLE slide, not `urls[0]`. A position-aligned array with a withheld first slide
  // (`['', 'https://…/slide-2.png']`) made `urls[0]` falsy, so the chain fell through to a hero or
  // the source photo and painted the wrong picture here — and in the poll, where readiness was
  // gated on this value, it painted no picture at all and polled its whole budget out.
  const slide = urls.find((url): url is string => typeof url === 'string' && url.length > 0)
  const content = input.content as { kind?: unknown; thumbnail_url?: unknown } | null
  const ownPoster = isMadeVideoKind(content?.kind) && typeof content?.thumbnail_url === 'string'
    ? content.thumbnail_url
    : styledVideoPoster(content)
  return (
    ownPoster ||
    slide ||
    (hero?.status === 'completed' ? hero?.image_url : null) ||
    input.sourceImageUrl ||
    null
  )
}

function nonEmptyImageUrl(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/**
 * Which picture a carousel slide should show in the open piece.
 *
 * The selected variant is the piece. `carousel_copy` / compacted `generated_image_urls`
 * can still describe a later unselected HTML attempt (empty slot at index 0, one
 * leftover end-card). Reading those first is how a selected AI pair vanished behind
 * "Slide 1 didn't render" on e700c5cf.
 */
export function resolveVisibleCarouselSlideImage(input: {
  selectedVariantUrl?: string | null
  slideImageUrl?: string | null
  fallbackUrl?: string | null
}): string {
  return (
    nonEmptyImageUrl(input.selectedVariantUrl) ??
    nonEmptyImageUrl(input.slideImageUrl) ??
    nonEmptyImageUrl(input.fallbackUrl) ??
    ''
  )
}
