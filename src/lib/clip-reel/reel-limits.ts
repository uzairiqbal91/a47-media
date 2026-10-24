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

/** Words a full stop does not end a sentence after ("Mr. Trump", "St. Louis", "No. 1"). */
const NOT_SENTENCE_ENDS = new Set(['mr', 'mrs', 'ms', 'dr', 'st', 'no', 'vs', 'jr', 'sr', 'prof', 'gen', 'lt', 'col', 'capt', 'gov', 'sen', 'rep', 'mt', 'ft', 'inc', 'co', 'corp', 'ltd', 'approx', 'est'])

/**
 * ENG-1625 — a styled reel page's line under the headline: its body's first whole sentence, when it is
 * short enough. A full stop after an abbreviation or initials ("U.S.", "Dr.") is not a sentence end; a
 * piece shorter than three words is not a line. Null when there is no such sentence. PURE.
 */
export function reelContextLine(body: string | undefined | null): string | null {
  const text = (body ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return null
  let first: string | null = null
  for (const m of text.matchAll(/[.!?]["'”’)]?(?=\s+["'“‘(]?[A-Z0-9]|$)/g)) {
    const candidate = text.slice(0, m.index + m[0].length)
    const last = candidate.slice(0, m.index).split(' ').pop() ?? ''
    if (m[0][0] === '.' && (NOT_SENTENCE_ENDS.has(last.toLowerCase()) || /^(?:[A-Za-z]\.)*[A-Za-z]$/.test(last))) continue
    first = candidate
    break
  }
  const line = first ?? (/[.!?]/.test(text) ? null : text)
  return line && line.split(' ').length >= 3 && line.length <= REEL_CONTEXT_MAX_CHARS ? line : null
}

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
