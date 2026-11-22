/**
 * ENG-2271 — a sign-up link per event (`/e/<event>`, e.g. `/e/pivot`).
 *
 * The link stores an "event click" in the same first-party cookie as a ChatGPT ad click
 * (ENG-2212), with source `event:<slug>`. On the new account's first dashboard visit,
 * `/api/attribution/claim` records it in `ad_attributions`, and the Stripe webhook stamps the first
 * payment there too. So one query counts sign-ups, makers and payers per event. Event rows are never
 * reported to OpenAI: only `chatgpt_ads` rows are ad conversions.
 *
 * Any well-formed slug works, so a new event needs no code change: just share `/e/<name>`.
 * Browser-safe.
 */
import type { AdClick } from '@/lib/analytics/openai-ads'

export const EVENT_SOURCE_PREFIX = 'event:'
export const CHATGPT_ADS_SOURCE = 'chatgpt_ads'

const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/

/** The event's slug in lower case, or null when it is not a plain short name. */
export function eventSlug(raw: string | null | undefined): string | null {
  const slug = raw?.trim().toLowerCase() ?? ''
  return SLUG.test(slug) ? slug : null
}

/** `content` is the link's optional `utm_content` (e.g. which slide or poster), kept short. */
export function eventClick(slug: string, now: number = Date.now(), content: string | null = null): AdClick {
  const tag = content?.trim().slice(0, 200) || null
  return {
    source: `${EVENT_SOURCE_PREFIX}${slug}`,
    oppref: null,
    campaign: slug,
    content: tag,
    path: `/e/${slug}`,
    at: now,
  }
}

/** Only ChatGPT ad clicks are reported to OpenAI's Conversions API. */
export function isOpenAiAdSource(source: string | null | undefined): boolean {
  return source === CHATGPT_ADS_SOURCE
}
