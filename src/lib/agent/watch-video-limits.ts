/**
 * ENG-1927 — the time limits one `watch_video` call lives inside, in one dependency-free place so
 * the executor, the workflow-safe registry and the watch itself read the same numbers, and a test
 * (`watch-deadline.test.ts`) fails if they stop fitting inside each other:
 *
 *   watch clock + one stage's overrun + charge and refund  ≤  tool timeout  ≤  ledger lease
 *
 * Pure constants: no imports.
 */

/** The ledger lease the executor gives a `watch_video` claim. An expired lease re-runs the paid watch. */
export const WATCH_VIDEO_LEASE_SECONDS = 330
/** The tool's own abort (`registration.timeoutMs`), which also kills the refund if it fires first. */
export const WATCH_VIDEO_TOOL_TIMEOUT_MS = 300_000
/** The watch's own clock, started just before the charge. */
export const WATCH_DEADLINE_MS = 270_000
/**
 * The most one stage runs past its timer: a killed ffmpeg, an aborted download, the temp directory
 * removed. Stages that need longer (Apify's settle reads, Monid's start call) reserve it up front.
 */
export const WATCH_STAGE_OVERRUN_MS = 10_000
/** The charge before the clock's work and the refund after it: two database calls. */
export const WATCH_BILLING_MARGIN_MS = 10_000
