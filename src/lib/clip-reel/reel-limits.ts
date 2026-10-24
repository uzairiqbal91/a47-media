/**
 * The reel's limits that the CARD needs too. Kept free of server imports so a client component can
 * read them without pulling the compositor's chain (sharp, ffmpeg) into the browser bundle.
 */

/** ENG-1038 — the longest headline that renders on a reel without cutting it (Phase 1 measure). */
export const REEL_HEADLINE_MAX_CHARS = 90

/**
 * ENG-1625 — the line of context drawn under the headline (Andre, 24 Oct: the brand layer is on-screen
 * text, no voiceover). Two short lines at most at its size.
 */
export const REEL_CONTEXT_MAX_CHARS = 80

/** ENG-1039 — a reel's shortest and longest window when a person sets the trim. */
export const REVIEW_TRIM_MIN_SECONDS = 8
export const REVIEW_TRIM_MAX_SECONDS = 60

/** `@handle` from an Instagram or TikTok post link, when the link names one (a /reel/ link does not). */
export function handleFromPostUrl(url: string): string | null {
  const match = /(?:instagram\.com|tiktok\.com)\/@?([A-Za-z0-9._]+)\/(?:reel|p|video)\//.exec(url)
  return match ? `@${match[1]}` : null
}

/** True for an Instagram or TikTok link. */
export function isInstagramOrTikTokUrl(url: string): boolean {
  try {
    return /(^|\.)instagram\.com$|(^|\.)tiktok\.com$/.test(new URL(url).hostname.toLowerCase())
  } catch {
    return false
  }
}
