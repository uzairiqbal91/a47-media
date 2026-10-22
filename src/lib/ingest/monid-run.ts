import { isApifyConfigured } from './apify'

/**
 * Bounded Monid HTTP run (POST /v1/run, poll GET /v1/runs/{id}): `monid-client.ts`, re-exported here.
 *
 * ENG-1118 — second source after Apify for social-post reads. Fail-open: missing key, a start
 * error, a failed/blocked/timed-out run, or a deadline all return null. Callers never throw a
 * Monid miss into the chat turn.
 */
export { monidHttpInput, monidRows, runMonidJson, type RunMonidJsonOptions } from './monid-client'

/**
 * Facebook, Instagram, TikTok and the X backup all need Apify or Monid. Threads and X syndication
 * do not. When both keys are unset the read must say so — a "private or blocked" sentence would
 * blame the platform for a server that was never configured.
 */
export function socialVendorsConfigured(): boolean {
  return isApifyConfigured() || Boolean(process.env.MONID_API_KEY?.trim())
}

export const SOCIAL_READ_UNCONFIGURED =
  'Social post reading is not configured (APIFY_TOKEN and MONID_API_KEY are unset).'
