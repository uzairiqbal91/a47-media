/**
 * ENG-1341 (Andre, 16 Oct) — a highlight reel of ONE video: its 3–5 strongest moments, on any topic,
 * joined in the order they happen in the video, inside the time the operator gave (60 s at most), at
 * the price of any chat reel. The pickers (a long YouTube video's transcript, a short video watched
 * whole) name the moments strongest first; the code keeps the strongest that fit. Pure and client-safe.
 */
import type { StyledClip, StyledPage } from './styled-request'

export const HIGHLIGHT_MOMENTS = { min: 3, max: 5 } as const
/** A reel's longest (Instagram's 60 s), and the shortest limit kept (3 moments need room to land). */
export const HIGHLIGHT_MAX_SECONDS = 60
export const HIGHLIGHT_MIN_SECONDS = 20
/**
 * A long video's moment is cut as its own part and placed on its quote and sentence edges after it
 * was picked: it may run on this much (and no more) to finish its sentence. The picks leave this room
 * per moment, so the joined reel never runs past the limit and loses its last moment.
 */
export const HIGHLIGHT_EDGE_SECONDS = 2

/** The seconds the picks aim at for a reel of `limit` seconds, `edge` left per moment (a guide for the prompt). PURE. */
export function highlightBudgetSeconds(limit: number, edge = 0): number {
  return limit - HIGHLIGHT_MOMENTS.min * edge
}

/** The longest one moment may be: the budget shared by the fewest moments a highlight reel has. PURE. */
export function highlightMomentMaxSeconds(limit: number, edge = 0): number {
  return Math.floor(highlightBudgetSeconds(limit, edge) / HIGHLIGHT_MOMENTS.min)
}

const NUMBER_WORDS: Record<string, number> = { ten: 10, fifteen: 15, twenty: 20, 'twenty-five': 25, thirty: 30, 'thirty-five': 35, forty: 40, 'forty-five': 45, fifty: 50, sixty: 60, one: 1, two: 2 }
const NUMBER = `(\\d+(?:\\.\\d+)?|${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join('|')})`
const LENGTH = new RegExp(`\\b${NUMBER}\\s*-?\\s*(s|secs?|seconds?|m|mins?|minutes?)\\b`, 'g')
/** Words that make a length the reel's limit: before it ("under", "max") or right after it ("max", "highlight reel", "long"). */
const LIMIT_BEFORE = /\b(?:under|max(?:imum)?|at\s+most|up\s+to|no\s+(?:more|longer)\s+than|less\s+than|within|to|keep\s+it|make\s+it|of|a|an|highlights?(?:\s+(?:reels?|videos?|clips?))?)\s*[,:–-]?\s*$/
const LIMIT_AFTER = /^\s*(?:max(?:imum)?\b|long\b|or\s+(?:less|under)\b|(?:highlights?\s+)?(?:reels?|videos?|clips?|cuts?|highlights?)\b)/

/**
 * The reel's length limit from the operator's own words ("60 secs max", "under 45 seconds", "a 30-second
 * highlight reel", "half a minute"): only a length their words make the limit — "each moment around 10
 * seconds" or "skip the first 10s" is not one. Held to 20–60 s; none named: 60 s. Links are left out (a
 * YouTube link's "t=30s" is not a length). PURE.
 */
export function highlightLimitSeconds(message: string): number {
  const text = message.replace(/https?:\/\/\S+/g, ' ').toLowerCase()
  const named: number[] = []
  for (const match of text.matchAll(LENGTH)) {
    const before = text.slice(0, match.index)
    const after = text.slice(match.index + match[0].length)
    if (!LIMIT_BEFORE.test(before) && !LIMIT_AFTER.test(after)) continue
    const amount = NUMBER_WORDS[match[1]] ?? Number(match[1])
    named.push(amount * (match[2].startsWith('m') ? 60 : 1))
  }
  if (/\bhalf\s+a\s+minute\b/.test(text)) named.push(30)
  const asked = named.filter((s) => Number.isFinite(s) && s > 0)
  if (!asked.length) return HIGHLIGHT_MAX_SECONDS
  return Math.max(HIGHLIGHT_MIN_SECONDS, Math.min(HIGHLIGHT_MAX_SECONDS, Math.floor(Math.min(...asked))))
}

/**
 * The moments a highlight reel keeps: taken strongest first (the picker's order) while they fit the
 * limit with `edge` seconds left each, overlapping none kept (nor within 2 × `edge`), at most 5; then put in the order they
 * happen in the video. PURE.
 */
export function fitHighlights<T extends { startSeconds: number; endSeconds: number }>(ranked: readonly T[], limit: number, edge = 0): T[] {
  const kept: T[] = []
  let used = 0
  for (const moment of ranked) {
    if (kept.length >= HIGHLIGHT_MOMENTS.max) break
    const seconds = moment.endSeconds - moment.startSeconds
    if (seconds <= 0 || used + seconds + edge * (kept.length + 1) > limit) continue
    // Two moments that may each run on `edge` never meet (a trimmed overlap could leave one too short).
    if (kept.some((k) => moment.startSeconds < k.endSeconds + 2 * edge && moment.endSeconds + 2 * edge > k.startSeconds)) continue
    kept.push(moment)
    used += seconds
  }
  return kept.sort((a, b) => a.startSeconds - b.startSeconds)
}

/**
 * The reel's one page: its moments' clips joined as given (the caller puts them in video order: a long
 * video's clips are each their own part, so their windows are not the video's seconds), its words
 * written for the whole reel. PURE.
 */
export function highlightReelPage(template: StyledPage, ordered: readonly StyledClip[], words: { headline: string; body: string }): StyledPage {
  return {
    ...template,
    role: 'reel',
    kind: 'video',
    headline: words.headline,
    body: words.body,
    clipMoment: ordered.map((c) => c.shows).filter(Boolean).join(' · ').slice(0, 300),
    clip: ordered[0],
    moreClips: ordered.slice(1, HIGHLIGHT_MOMENTS.max),
    alternates: [],
    useClipOfPage: undefined,
  }
}
