/**
 * ENG-2212 — ChatGPT Ads (OpenAI Ads) measurement: which sign-ups and first payments came from an ad.
 *
 * Three pieces:
 *   1. The OpenAI Measurement Pixel (`components/analytics/OpenAiAdsPixel`) runs on the live site and
 *      keeps the ad click reference (`oppref`) in its own `__oppref` cookie.
 *   2. `AdClickCapture` also writes our own first-party cookie (`AD_CLICK_COOKIE`) when someone lands
 *      from an ad, so the click is still known on preview deployments and when the pixel is blocked.
 *   3. The server attaches the click to the new account (`ad_attributions`) and reports
 *      `registration_completed` and, on the first paid invoice, `subscription_created` through the
 *      Conversions API. Event ids are stable per account, so a retry is deduplicated by OpenAI.
 *
 * This file holds the shared vocabulary; the browser-safe helpers come first.
 */

/** Our own record of the ad click. Readable by the browser so it knows when to claim. */
export const AD_CLICK_COOKIE = 'a47_ad_click'
/** The pixel's cookie (set by OpenAI's SDK). */
export const OPENAI_OPPREF_COOKIE = '__oppref'
/** OpenAI's browser id cookie, passed to the Conversions API unhashed when present. */
export const OPENAI_OBREF_COOKIE = '__obref'

export const AD_CLICK_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

export type AdClick = {
  source: string
  oppref: string | null
  campaign: string | null
  content: string | null
  path: string
  /** Unix ms of the landing. */
  at: number
}

const MAX_FIELD = 200

function clip(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed.slice(0, MAX_FIELD) : null
}

/**
 * The ad click a landing URL carries, or null. OpenAI appends `oppref` to every ad click; a
 * `utm_source` of chatgpt/openai is also accepted so a hand-tagged destination URL still counts.
 */
export function adClickFromSearchParams(params: URLSearchParams, path: string, now: number = Date.now()): AdClick | null {
  const oppref = clip(params.get('oppref'))
  const utmSource = clip(params.get('utm_source'))?.toLowerCase() ?? null
  const fromChatGpt = utmSource === 'chatgpt' || utmSource === 'openai' || utmSource === 'chatgpt_ads'
  if (!oppref && !fromChatGpt) return null
  return {
    source: 'chatgpt_ads',
    oppref,
    campaign: clip(params.get('utm_campaign')),
    content: clip(params.get('utm_content')),
    path: path.slice(0, MAX_FIELD),
    at: now,
  }
}

export function encodeAdClick(click: AdClick): string {
  return encodeURIComponent(JSON.stringify(click))
}

/** Reads the cookie back; anything malformed is treated as no click. */
export function decodeAdClick(raw: string | undefined | null): AdClick | null {
  if (!raw) return null
  try {
    const value = JSON.parse(decodeURIComponent(raw)) as Partial<AdClick>
    if (typeof value !== 'object' || value === null) return null
    if (typeof value.at !== 'number' || !Number.isFinite(value.at)) return null
    return {
      source: typeof value.source === 'string' ? value.source.slice(0, MAX_FIELD) : 'chatgpt_ads',
      oppref: typeof value.oppref === 'string' ? clip(value.oppref) : null,
      campaign: typeof value.campaign === 'string' ? clip(value.campaign) : null,
      content: typeof value.content === 'string' ? clip(value.content) : null,
      path: typeof value.path === 'string' ? value.path.slice(0, MAX_FIELD) : '/',
      at: value.at,
    }
  } catch {
    return null
  }
}

/** Accounts created more than this long before the click are existing users, not ad sign-ups. */
const PRE_CLICK_GRACE_MS = 2 * 60 * 1000

/**
 * Whether an account counts as a sign-up from this click: it was created after the click (with a
 * little clock slack) and inside the 30-day cookie window. An existing user who clicks the ad and
 * logs in is not a new sign-up.
 */
export function isSignupFromClick(userCreatedAt: string, click: { at: number }): boolean {
  const created = new Date(userCreatedAt).getTime()
  if (!Number.isFinite(created)) return false
  return created >= click.at - PRE_CLICK_GRACE_MS && created - click.at <= AD_CLICK_MAX_AGE_SECONDS * 1000
}

/** Stable Conversions API ids: one sign-up and one first payment per account. */
export const signupEventId = (userId: string) => `signup_${userId}`
export const firstPaymentEventId = (userId: string) => `first_paid_${userId}`
