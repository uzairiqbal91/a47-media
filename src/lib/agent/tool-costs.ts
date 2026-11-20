/**
 * Pure metadata shared by the workflow-safe registry and Node-only tool executors.
 *
 * ENG-1142: every `*_CREDIT_COST` here is US cents of usage, from `@/lib/usage/prices` (which has
 * no imports, so the workflow-safe registry can still reach it).
 */
import {
  READ_IMAGE_CENTS,
  READ_SOCIAL_ACCOUNT_CENTS,
  RESEARCH_TOPIC_CENTS,
  TREND_SCAN_CENTS,
  VIDEO_STILLS_CENTS,
  VIDEO_STILLS_TOPIC_CENTS,
  WATCH_VIDEO_CENTS,
  WATCH_VIDEO_MAX_CENTS,
  WATCH_VIDEO_NOT_WATCHED_CENTS,
} from '@/lib/usage/prices'

export const READ_IMAGE_URL_CREDIT_COST = READ_IMAGE_CENTS
/** Same vendor leg as `read_image_url` — the fetch/re-host half is skipped, the vision call is not. */
export const READ_ATTACHMENT_CREDIT_COST = READ_IMAGE_CENTS
export const WATCH_VIDEO_CREDIT_COST = WATCH_VIDEO_CENTS
/** ENG-1953 — the most one watch can cost: a YouTube video at the 2½-hour limit, priced by length. */
export const WATCH_VIDEO_MAX_CREDIT_COST = WATCH_VIDEO_MAX_CENTS
/** ENG-1936 — `find_video_stills`: up to 6 stills, refunded pro rata for any that do not arrive. */
export const FIND_VIDEO_STILLS_CREDIT_COST = VIDEO_STILLS_CENTS
/** ENG-1941 — the same ask by topic (the part found from the transcript first). */
export const FIND_VIDEO_STILLS_TOPIC_CREDIT_COST = VIDEO_STILLS_TOPIC_CENTS
/** ENG-1936 — the most stills one `find_video_stills` call returns (and what its price buys). */
export const MAX_CHAT_VIDEO_STILLS = 6
/** ENG-1925 — the price of a caption-only result (`partialReason: 'not_watched'`). */
export const WATCH_VIDEO_NOT_WATCHED_CREDIT_COST = WATCH_VIDEO_NOT_WATCHED_CENTS

/**
 * ENG-1925 — how much of a watch charge goes back when the video was not watched. Never negative
 * and never more than was charged, so a later price above the charge cannot turn into a top-up.
 */
export function notWatchedRefundCents(chargedCents: number): number {
  return Math.max(0, chargedCents - Math.min(chargedCents, WATCH_VIDEO_NOT_WATCHED_CREDIT_COST))
}
/** `research_topic`'s own search leg, before any video it watches. */
export const RESEARCH_TOPIC_CREDIT_COST = RESEARCH_TOPIC_CENTS

/**
 * How many videos ONE `research_topic` call may watch. A pasted list is not a budget to spend.
 *
 * Lives here rather than beside the reader that enforces it because `tool-registrations.ts` needs it
 * for that tool's credit quote, and the registry's static import graph must never reach a Node
 * built-in — `operator-video-source.ts` imports `node:crypto`. Neither tsc nor the test suite can
 * see that violation; only `npm run build` can.
 */
export const MAX_VIDEO_SOURCES_PER_RESEARCH = 3
/**
 * ENG-482 — one live search per scan. Measured 2026-09-03: $0.020–$0.043 per call, the top of that
 * range being a scan that found NOTHING (the refusal still ran the search). Priced like
 * `research_topic`'s single search leg, and charged on an empty result too, because the empty
 * result is the one that cost the most.
 */
export const SCAN_TRENDING_CREDIT_COST = TREND_SCAN_CENTS
/**
 * ENG-577 — one Apify listing per account read.
 *
 * Priced like `scan_trending` for the same reason: one metered vendor call per operator question,
 * charged before it leaves and charged on an empty result too, because Apify bills a run that
 * returned nothing. The dollar ceiling on the run itself is `ACCOUNT_POSTS_MAX_CHARGE_USD` ($0.15),
 * enforced by the reader; this is the operator-facing credit.
 */
export const READ_SOCIAL_ACCOUNT_CREDIT_COST = READ_SOCIAL_ACCOUNT_CENTS

/**
 * ENG-558's listing bounds, hoisted here by ENG-577 so both sides can read one copy.
 *
 * `read_social_account` quotes both numbers in its model-facing schema, and the tool registry is
 * bundled for a runtime with no Node — importing `ingest/instagram-account-posts.ts` from there
 * would drag in `./apify` and `node:crypto`, which only `npm run build` can catch. Same reasoning as
 * {@link MAX_VIDEO_SOURCES_PER_RESEARCH} above. `instagram-account-posts.ts` re-exports these.
 */
export const ACCOUNT_POSTS_WINDOW_HOURS = 48
/** Hard ceiling on posts per account, whatever a caller asks for. */
export const ACCOUNT_POSTS_MAX = 12
/** Caption characters kept. Enough to see the angle; a lead is not a document. */
export const ACCOUNT_POST_CAPTION_CHARS = 400
