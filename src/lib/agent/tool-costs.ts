/** Pure metadata shared by the workflow-safe registry and Node-only tool executors. */
export const READ_IMAGE_URL_CREDIT_COST = 1
/** Same vendor leg as `read_image_url` — the fetch/re-host half is skipped, the vision call is not. */
export const READ_ATTACHMENT_CREDIT_COST = 1
export const WATCH_VIDEO_CREDIT_COST = 3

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
export const SCAN_TRENDING_CREDIT_COST = 1
