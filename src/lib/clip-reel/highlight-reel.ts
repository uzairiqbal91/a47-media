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

/**
 * ENG-1835 (Aurum, 2 Nov: "a 30-second teaser, fast paced, quick cuts of short clips that build hype"
 * came back as one long clip, twice) — a trailer: 6–8 quick cuts of 2–5 s from across the episode, in
 * the order said, original sound under a music bed and a sound effect on every cut, ending on a "Watch
 * the full episode" card (Andre, 3 Nov). 30 s of cuts unless the operator names a length; the card plays
 * after them (ENG-1872, Andre, 4 Nov).
 */
export const TRAILER = {
  defaultSeconds: 30,
  /** Fewer usable cuts than this and it is no trailer: the reel fails and says so. */
  min: 5,
  /** ENG-1872 — the cuts a trailer is planned and promised with (Andre's 6–8); `min` is only the floor. */
  plannedMin: 6,
  max: 8,
  momentMinSeconds: 2,
  momentMaxSeconds: 5,
  /** A cut may run on this much to land its word (a trailer's cut need not finish its sentence). */
  edgeSeconds: 0.5,
  endCardSeconds: 2.5,
} as const

/** What a highlight reel was asked for: its limit, and whether it is a trailer. */
export interface HighlightAsk { maxSeconds: number; trailer?: boolean }

/** How many moments, of what length, inside how many seconds of cuts (a trailer's end card left out). PURE. */
export interface HighlightShape {
  min: number
  max: number
  momentMin?: number
  /** The longest a moment may be and still be kept. */
  momentMax?: number
  /** ENG-1872 — the longest the picker is ASKED for, so enough cuts fit (a trailer's 6–8 in its seconds). */
  momentAim?: number
  cutsSeconds: number
  edge?: number
}
export function highlightShape(ask: HighlightAsk): HighlightShape {
  if (!ask.trailer) return { min: HIGHLIGHT_MOMENTS.min, max: HIGHLIGHT_MOMENTS.max, cutsSeconds: ask.maxSeconds }
  const cutsSeconds = trailerCutsSeconds(ask.maxSeconds)
  return {
    min: TRAILER.min,
    max: TRAILER.max,
    momentMin: TRAILER.momentMinSeconds,
    momentMax: TRAILER.momentMaxSeconds,
    momentAim: trailerMomentAimSeconds(cutsSeconds),
    cutsSeconds,
    edge: TRAILER.edgeSeconds,
  }
}

/**
 * ENG-1872 (Andre, 4 Nov: "end card outside the 30 s") — a trailer's cuts fill the length asked for,
 * and the "Watch the full episode" card plays after them; only past Instagram's 60 s does the card come
 * out of the cuts' time. PURE.
 */
export function trailerCutsSeconds(maxSeconds: number): number {
  return Math.max(10, Math.min(maxSeconds, HIGHLIGHT_MAX_SECONDS - TRAILER.endCardSeconds))
}

/**
 * ENG-1872 (prod, 4 Nov: asked for a 30 s trailer, the picker gave 4–5 s moments and only 5 fit its
 * 23.5 s: 23.5 s in all) — the cut length the picker is asked for: what lets the planned fewest (6)
 * cuts fit, run-ons included, in half seconds, between the shortest cut and the longest. A 30 s
 * trailer asks for 2–4 s cuts (6–8 of them); a 60 s one keeps 2–5 s. PURE.
 */
export function trailerMomentAimSeconds(cutsSeconds: number): number {
  const budget = cutsSeconds - TRAILER.max * TRAILER.edgeSeconds
  const aim = Math.floor((budget / TRAILER.plannedMin) * 2) / 2
  return Math.min(TRAILER.momentMaxSeconds, Math.max(TRAILER.momentMinSeconds + 0.5, aim))
}

/** The seconds the picks aim at for a reel of `limit` seconds, `edge` left per moment (a guide for the prompt). PURE. */
export function highlightBudgetSeconds(limit: number, edge = 0, shape?: HighlightShape): number {
  // A trailer's cuts each leave their run-on (review: told 25 s, the fit kept only 23.5 s of 8 picks).
  const counted = shape?.momentMax ? shape.max : shape?.min ?? HIGHLIGHT_MOMENTS.min
  return (shape?.cutsSeconds ?? limit) - counted * edge
}

/** The longest one moment may be: the budget shared by the fewest moments a highlight reel has (a trailer's: 5 s). PURE. */
/** ENG-1872 — the longest a moment the picker is asked for: a trailer's aim, else the longest kept. PURE. */
export function highlightMomentAskSeconds(limit: number, edge = 0, shape?: HighlightShape): number {
  return shape?.momentAim ?? highlightMomentMaxSeconds(limit, edge, shape)
}

export function highlightMomentMaxSeconds(limit: number, edge = 0, shape?: HighlightShape): number {
  if (shape?.momentMax) return shape.momentMax
  return Math.floor(highlightBudgetSeconds(limit, edge, shape) / (shape?.min ?? HIGHLIGHT_MOMENTS.min))
}

const NUMBER_WORDS: Record<string, number> = { ten: 10, fifteen: 15, twenty: 20, 'twenty-five': 25, thirty: 30, 'thirty-five': 35, forty: 40, 'forty-five': 45, fifty: 50, sixty: 60, one: 1, two: 2 }
const NUMBER = `(\\d+(?:\\.\\d+)?|${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join('|')})`
const LENGTH = new RegExp(`\\b${NUMBER}\\s*-?\\s*(s|secs?|seconds?|m|mins?|minutes?)\\b`, 'g')
/** Words that make a length the reel's limit: before it ("under", "max") or right after it ("max", "highlight reel", "long"). */
const LIMIT_BEFORE = /\b(?:under|max(?:imum)?|at\s+most|up\s+to|no\s+(?:more|longer)\s+than|less\s+than|within|to|keep\s+it|make\s+it|of|a|an|highlights?(?:\s+(?:reels?|videos?|clips?))?)\s*[,:–-]?\s*$/
const LIMIT_AFTER = /^\s*(?:max(?:imum)?\b|long\b|or\s+(?:less|under)\b|(?:highlights?\s+)?(?:reels?|videos?|clips?|cuts?|highlights?|trailers?|teasers?|promos?)\b)/

/**
 * The reel's length limit from the operator's own words ("60 secs max", "under 45 seconds", "a 30-second
 * highlight reel", "half a minute"): only a length their words make the limit — "each moment around 10
 * seconds" or "skip the first 10s" is not one. Held to 20–60 s; none named: 60 s. Links are left out (a
 * YouTube link's "t=30s" is not a length). PURE.
 */
export function highlightLimitSeconds(message: string, fallback: number = HIGHLIGHT_MAX_SECONDS): number {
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
  if (!asked.length) return fallback
  return Math.max(HIGHLIGHT_MIN_SECONDS, Math.min(HIGHLIGHT_MAX_SECONDS, Math.floor(Math.min(...asked))))
}

/**
 * The moments a highlight reel keeps: taken strongest first (the picker's order) while they fit the
 * limit with `edge` seconds left each, overlapping none kept (nor within 2 × `edge`), at most 5; then put in the order they
 * happen in the video. PURE.
 */
export function fitHighlights<T extends { startSeconds: number; endSeconds: number }>(ranked: readonly T[], limit: number, edge = 0, max: number = HIGHLIGHT_MOMENTS.max): T[] {
  const kept: T[] = []
  let used = 0
  for (const moment of ranked) {
    if (kept.length >= max) break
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
export function highlightReelPage(template: StyledPage, ordered: readonly StyledClip[], words: { headline: string; body: string }, max: number = HIGHLIGHT_MOMENTS.max): StyledPage {
  return {
    ...template,
    role: 'reel',
    kind: 'video',
    headline: words.headline,
    body: words.body,
    clipMoment: ordered.map((c) => c.shows).filter(Boolean).join(' · ').slice(0, 300),
    clip: ordered[0],
    moreClips: ordered.slice(1, max),
    alternates: [],
    useClipOfPage: undefined,
  }
}

/**
 * ENG-1835 — the operator asked for a trailer or teaser OF a video: "a 30-second teaser", "make a
 * trailer", "cut a promo video", "quick cuts", "fast cuts", "a sizzle reel", "a hype reel". A trailer
 * that is the subject ("a reel about the new GTA 6 trailer", "this trailer"), a promo code, a "short
 * clip" or a "fast-paced reel" is not one (review). Links are left out. PURE.
 */
export function asksForTrailer(message: string): boolean {
  const t = message.replace(/https?:\/\/\S+/g, ' ').toLowerCase()
  // "a/an [30-second] teaser", "make/cut/create/turn … into a trailer", "as a teaser": asked for, not talked about.
  const asked = /\b(?:a|an|as|into|make|cut|create|edit|build|want|need)\s+(?:(?:\d+|thirty|twenty|sixty|forty|forty-five)[\s-]*(?:s|secs?|seconds?|min|minutes?)\b[\s-]*(?:long\s+)?|quick\s+|short\s+|punchy\s+|fast[\s-]paced\s+|hype\s+)?(?:trailers?|teasers?|sizzle(?:\s+reels?)?|hype\s+(?:reels?|videos?|cuts?)|promo\s+(?:reels?|videos?|clips?|cuts?))\b/
  if (asked.test(t)) return true
  return /\b(?:quick|fast|rapid|snappy)[\s-]+(?:paced\s+)?cuts?\b/.test(t) || /\bquick[\s-]+(?:fire\s+)?(?:clips|edits)\b/.test(t)
}
