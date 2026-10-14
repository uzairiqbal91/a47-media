/**
 * ENG-1268 (V4) — the `content` of a style-matched video piece (`STYLED_VIDEO_KIND`, ENG-1264) and
 * whether it can post. Pure and client-safe (the feed, the review card and the publisher read it).
 *
 * A reel is one video in the row's `video_url`. A carousel is its pages in order, each a video, a
 * photo or a text page (`pages[].url`); Instagram takes 2 to 10 items, sizes every item to the first
 * (all pages are 4:5) and plays at most 60 s of a carousel video.
 */
import { isStyledVideoContent } from './agent-media-kinds'

export const STYLED_CAROUSEL_MIN_PAGES = 2
export const STYLED_CAROUSEL_MAX_PAGES = 10
export const STYLED_CAROUSEL_VIDEO_MAX_SECONDS = 60
export const STYLED_REEL_MAX_SECONDS = 90

export interface StyledVideoCredit {
  /** The creator as the caption names them: "FORMULA 1", "@evolving.ai". */
  name: string
  platform: string
  url?: string
}

export interface StyledVideoPage {
  kind: 'video' | 'photo' | 'text'
  /** The page's finished media (an mp4 for a video page, a JPEG otherwise); absent until made. */
  url?: string
  seconds?: number
  headline?: string
  credits?: StyledVideoCredit[]
  /** A person must tick these before approving (V7). */
  flags?: { sensitive?: boolean; fan_upload?: boolean; promo?: boolean; graphics?: boolean }
}

export interface StyledVideoContent {
  kind: 'styled_video'
  format: 'reel' | 'carousel'
  /** The caption: the writer's text, "Sources: …" and "Video: …" credits (V6). */
  text?: string
  thumbnail_url?: string
  /** A reel's length in seconds, written when it is made; a reel of unknown length does not post. */
  seconds?: number
  /** The style it was drawn in: `preset:<id>` or a saved style's id. */
  style_ref?: string
  pages: StyledVideoPage[]
}

const PAGE_KINDS = new Set(['video', 'photo', 'text'])

/** A page as stored; anything that is not a page object reads as an unfinished page (no url). */
function readPage(page: unknown): StyledVideoPage {
  if (!page || typeof page !== 'object') return { kind: 'text' }
  const p = page as Partial<StyledVideoPage>
  return {
    ...p,
    kind: PAGE_KINDS.has(p.kind as string) ? p.kind as StyledVideoPage['kind'] : 'text',
    url: typeof p.url === 'string' && p.url ? p.url : undefined,
    seconds: knownSeconds(p.seconds),
  }
}

function knownSeconds(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

export function styledVideoContent(content: unknown): StyledVideoContent | null {
  if (!isStyledVideoContent(content)) return null
  const c = content as Partial<StyledVideoContent>
  if (c.format !== 'reel' && c.format !== 'carousel') return null
  return {
    ...c,
    kind: 'styled_video',
    format: c.format,
    seconds: knownSeconds(c.seconds),
    pages: Array.isArray(c.pages) ? c.pages.map(readPage) : [],
  } as StyledVideoContent
}

/**
 * Why this styled video cannot post now, or null when it can. The registry offers no destination for
 * one that cannot, and the publisher refuses it. PURE.
 *
 * What posts is what a person approved: every writer of `pages` or a reel's `video_url` (the maker,
 * V6, and the review card's swaps, V7) puts the piece back to pending review in the same write.
 */
export function styledVideoNotPostable(output: { content?: unknown; video_url?: string | null; video_status?: string | null }): string | null {
  const video = styledVideoContent(output.content)
  if (!video) return 'This is not a style-matched video.'
  // ENG-1271 — a video being changed (or still a plan) never posts: its pages are being replaced.
  const planStatus = (output.content as { plan_status?: unknown } | null)?.plan_status
  if (planStatus !== undefined && planStatus !== 'made') return 'The video is being changed. Post it once the change shows and it is approved again.'
  if (video.format === 'reel') {
    if (output.video_status !== 'completed' || !output.video_url) return 'The reel is not finished yet.'
    if (video.seconds === undefined) return 'The reel\'s length is not known, so it cannot be checked against Instagram\'s limit.'
    if (video.seconds > STYLED_REEL_MAX_SECONDS) return `The reel runs over ${STYLED_REEL_MAX_SECONDS} seconds.`
    return null
  }
  const pages = video.pages
  if (pages.length < STYLED_CAROUSEL_MIN_PAGES) return `An Instagram carousel needs at least ${STYLED_CAROUSEL_MIN_PAGES} pages.`
  if (pages.length > STYLED_CAROUSEL_MAX_PAGES) return `An Instagram carousel takes at most ${STYLED_CAROUSEL_MAX_PAGES} pages; this one has ${pages.length}.`
  const missing = pages.findIndex((p) => !p.url)
  if (missing >= 0) return `Page ${missing + 1} is not finished yet.`
  const unknown = pages.findIndex((p) => p.kind === 'video' && p.seconds === undefined)
  if (unknown >= 0) return `Page ${unknown + 1}'s length is not known, so it cannot be checked against Instagram's limit.`
  const long = pages.findIndex((p) => p.kind === 'video' && p.seconds! > STYLED_CAROUSEL_VIDEO_MAX_SECONDS)
  if (long >= 0) return `Page ${long + 1} runs over ${STYLED_CAROUSEL_VIDEO_MAX_SECONDS} seconds, the most Instagram plays in a carousel.`
  return null
}

/** The feed's poster for a styled video with no `thumbnail_url`: its first finished photo or text page. */
export function styledVideoPoster(content: unknown): string | null {
  const video = styledVideoContent(content)
  if (!video) return null
  if (video.thumbnail_url) return video.thumbnail_url
  return video.pages.find((p) => p.kind !== 'video' && p.url)?.url ?? null
}
