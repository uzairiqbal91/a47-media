/**
 * Resolve a pasted social POST url to its media, so the agent can look at it (ENG-176 B, ENG-83).
 *
 * ── The problem this solves ──
 * An operator pastes an Instagram post and says "recreate this style". The agent correctly reaches
 * for `read_image_url`, which magic-byte-checks for raster bytes and gets HTML — Instagram's public
 * endpoint is a login wall — so the reference is unusable and the operator is told to take a
 * screenshot. What the visual-reference case actually needs is not the POST, it is the post's IMAGE.
 * ENG-83 extends the same idea to VIDEO: a TikTok or a reel is fetched here, as bytes, so
 * `watch_video` can send them to Gemini (docs/probes/2026-09-07-multimodal-watch).
 *
 * ── Why Apify, and why this is not a new vendor ──
 * This platform already pays for Apify and already has a working integration (`apify.ts`: client,
 * cost caps, webhook, reconciler). Resolving one post's media is another actor on an account we
 * already hold, not a new billing relationship or a new credential.
 *
 * ── `.call()` here, when `apify.ts` warns against it ──
 * That module's header says `.call()` "is a function that cannot succeed here", and for INGEST that
 * is right: actor default timeouts are seven days, Vercel's ceiling is 300s, so an unbounded
 * client-side poll can only strand a paid run. The objection is to the UNBOUNDED wait, not to the
 * method. A single-post resolve is a ~10-40s job that has to finish INSIDE the chat turn — the turn
 * gate requires the reference to resolve before drafting, so a webhook-and-reconciler design cannot
 * answer the question being asked. So the run is bounded with an EXPLICIT deadline well under the
 * route budget, and a run that outlives it is aborted rather than waited on.
 *
 * Failure is always a clean value: `null` for the image resolver (the caller falls back to today's
 * honest "attach a screenshot"), a typed `{ ok: false, code }` for the video acquisition.
 */

import { unlink } from 'node:fs/promises'
import { join } from 'node:path'

import { isApifyConfigured, fetchDatasetItems, runActorBounded, SINGLE_POST_MAX_CHARGE_USD } from './apify'
import { monidRows, runMonidJson, SOCIAL_READ_UNCONFIGURED, socialVendorsConfigured } from './monid-run'
import { FACEBOOK_CDN_HOST_SUFFIXES, hostMatchesSuffixes, isFacebookCdnHost, isSocialHost } from '@/lib/net/social-hosts'
import { safeFetch } from '@/lib/net/safe-fetch'
import { downloadBoundedVideo } from '@/lib/net/download-bounded-video'
import { APIFY_SETTLE_RESERVE_MS, MONID_RESERVE_MS, paidRunBudget, stageBudgetMs } from '@/lib/net/stage-deadline'
import { withSeparateAudio } from './instagram-audio'
import { titleLanguage } from './youtube-moment'
import {
  fetchInstagramPostClip,
  INSTAGRAM_MEDIA_HOST_SUFFIXES,
  isInstagramPostUrl,
  recordApifyCost,
  type CostSink,
} from '@/lib/clip-reel/fetch-instagram-clip'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { validateYouTubeUrl } from '@/lib/agent/watch-video'
import { canonicalXStatusUrl, downloadXVideoFile, readXPost, X_HOSTS } from './x-video'
import type { ReelCostRef } from '@/lib/clip-reel/reel-watch'
import { fetchThreadsPost, isThreadsHost, threadsPostRef } from '@/lib/ai/threads-post'

/**
 * Handles single posts by direct URL (Instagram posts, reels, carousels), unlike
 * `ACTORS.instagram` in `apify.ts`, which is a PROFILE scraper and cannot answer "this one post".
 */
const POST_ACTOR = 'apify/instagram-scraper'

/**
 * How long the chat turn will wait. The chat route's ceiling is 300s and the turn still has to
 * generate afterwards, so this is deliberately a fraction of it: a reference is a nice-to-have, and
 * spending the whole budget waiting for one would cost the operator the content itself.
 */
const RESOLVE_WAIT_SECS = 75

/* ────────────────────────── ENG-773: Facebook posts and videos ────────────────────────── */

/**
 * ENG-773 — one Facebook POST by URL (text, page, time, photos). Recorded 2026-09-21 against
 * NASA's Moon-night post (`fixtures/facebook-post.json`): `startUrls` + `resultsLimit: 1` +
 * `captionText: true` answers in ~5 s with `text`, `link`, `time`, `pageName`, `user.name` and
 * `media[].photo_image.uri`. For a REEL url the same actor returns `message.text` and `video.id`
 * but no playable url (`fixtures/facebook-reel-post.json`), which is why videos need the second actor.
 */
export const FACEBOOK_POST_ACTOR = 'apify/facebook-posts-scraper'
/**
 * The MP4 for a Facebook reel or video. Recorded 2026-09-21 (`fixtures/facebook-video-download.json`):
 * `{ url }` → `result.medias[]` with direct HD/SD MP4 links on `*.fbcdn.net`, `result.duration` (ms)
 * and `result.title`. It charges a START fee plus $0.003 per result, so the cap below is the one
 * number that decides whether it runs at all: a $0.10 probe cap aborted a run that had already
 * produced its row.
 *
 * ENG-791 — the start fee is $0.09 PER GB of memory, and the actor's default is 2 GB, so every
 * watch paid $0.18 before its $0.003 row for a ~10 s metadata lookup. Probed 2026-09-22 at 1 GB
 * with the NASA reel (`run NU9VgNJX4HCgGTPSo`): SUCCEEDED in 7.2 s, 3 media rows, one start event,
 * $0.090. The cap follows: $0.09 + $0.003 + platform usage sits well inside $0.15.
 */
export const FACEBOOK_VIDEO_ACTOR = 'easyapi/facebook-video-download'
export const FACEBOOK_VIDEO_MAX_CHARGE_USD = 0.15
export const FACEBOOK_VIDEO_MEMORY_MBYTES = 1_024
const FACEBOOK_VIDEO_TIMEOUT_SECS = 90
const FACEBOOK_VIDEO_WAIT_MS = 75_000
/**
 * The bytes may come only from Facebook's media CDN. Deliberately NARROWER than
 * `INSTAGRAM_MEDIA_HOST_SUFFIXES` (which also lists `facebook.com`/`instagram.com`, page hosts): the
 * url is actor output, and an HTML page is not a video. Keep the two lists in sight of each other.
 */
export const FACEBOOK_MEDIA_HOST_SUFFIXES = FACEBOOK_CDN_HOST_SUFFIXES

/** `facebook.com` and its mobile/basic subdomains. `fb.watch` short links are deferred (a redirect hop). */
export function isFacebookHost(url: string): boolean {
  try {
    return /^(?:www\.|m\.|web\.|mbasic\.|business\.)?facebook\.com$/.test(new URL(url).hostname.toLowerCase().replace(/\.$/, ''))
  } catch {
    return false
  }
}

/** `/<page>/posts/<id>` and the modern copy-link `/share/p/<code>` — one post. A page or a group is not. */
export function isFacebookPostUrl(url: string): boolean {
  if (!isFacebookHost(url)) return false
  try {
    const path = new URL(url).pathname
    return /^\/[^/]+\/posts\/[^/]+/.test(path) || /^\/share\/p\/[^/]+/.test(path)
  } catch {
    return false
  }
}

/** `/reel/<id>`, `/<page>/videos/<id>`, `/watch?v=<id>`, `/share/(v|r)/<code>` — one video. */
export function isFacebookVideoUrl(url: string): boolean {
  if (!isFacebookHost(url)) return false
  try {
    const u = new URL(url)
    const path = u.pathname
    if (/^\/reel\/\d+/.test(path)) return true
    if (/^\/[^/]+\/videos\/[^/]+/.test(path)) return true
    if (/^\/watch\/?$/.test(path) && /^\d+$/.test(u.searchParams.get('v') ?? '')) return true
    return /^\/share\/[vr]\/[^/]+/.test(path)
  } catch {
    return false
  }
}

export interface FacebookPost {
  text?: string
  /** The page's display name — becomes the author label. */
  pageName?: string
  /** ISO 8601 from the row's `time` / `creation_time`. */
  postedAt?: string
  /** Full-size photo urls, in order. */
  images: string[]
  /** True when the row carries a video id — the posts actor cannot play it, the video actor can. */
  hasVideo: boolean
  postUrl: string
  /**
   * ENG-1930 — the video's spoken subtitles (`video_available_captions_locales`, English first), as
   * plain text. A hint for the watch to check names and numbers against the audio, never a caption.
   */
  spokenCaptions?: string
}

/** Actor rows sometimes label a reel as the page (`pageName: "reel"`). Those are not authors. */
const FACEBOOK_PLACEHOLDER_PAGE_NAMES = new Set(['reel', 'reels', 'watch', 'video', 'facebook'])

function facebookHttpsUrl(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('https://') ? value : null
}

/** Spoken captions on a video row are SRT. Skip cue numbers and timestamps. */
export function facebookCaptionFromSrt(raw: string): string {
  const parts: string[] = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || /^\d+$/.test(trimmed) || /-->/.test(trimmed)) continue
    parts.push(trimmed)
  }
  return parts.join(' ').trim()
}

function facebookImagesFromRow(r: Record<string, unknown>): string[] {
  const images: string[] = []
  const push = (value: unknown) => {
    const url = facebookHttpsUrl(value)
    // A page URL (facebook.com) or a lookalike host (notfbcdn.net) is not an image. Video
    // downloads already refuse anything that is not fbcdn.net; photos must use the same gate
    // or read_image_url fetches the page itself.
    if (url && isFacebookCdnHost(url) && !images.includes(url) && images.length < MAX_CAROUSEL_SLIDES) images.push(url)
  }
  for (const m of Array.isArray(r.media) ? r.media : []) {
    if (!m || typeof m !== 'object') continue
    const mm = m as Record<string, unknown>
    const photo = mm.photo_image && typeof mm.photo_image === 'object' ? (mm.photo_image as Record<string, unknown>).uri : null
    push(photo ?? mm.thumbnail)
  }
  // ENG-1118 — a `/posts/…` URL can be a VIDEO row (`__typename: Video`). Photos live on
  // `preferred_thumbnail.image.uri`, not `media[]`.
  const thumb = r.preferred_thumbnail && typeof r.preferred_thumbnail === 'object'
    ? (r.preferred_thumbnail as Record<string, unknown>)
    : null
  const thumbImage = thumb?.image && typeof thumb.image === 'object' ? (thumb.image as Record<string, unknown>) : null
  push(thumbImage?.uri ?? thumb?.uri ?? r.thumbnail)
  return images
}

/** One-word / tiny strings are not a post caption (live miss: Indonesian "Saya" on a NASA video row). */
function isThinFacebookCaption(text: string): boolean {
  const t = text.trim()
  if (t.length < 8) return true
  return /^(saya|ok|okay|yes|no|hi|hey|lol|wow|nice|cool|love this|this|video)$/i.test(t)
}

function facebookWrittenCaption(r: Record<string, unknown>): string {
  const message = r.message && typeof r.message === 'object' ? (r.message as Record<string, unknown>) : null
  for (const candidate of [r.text, message?.text, r.savable_description]) {
    if (typeof candidate !== 'string') continue
    const t = candidate.trim()
    if (t && !isThinFacebookCaption(t)) return t
  }
  return ''
}

function facebookLocaleIsEnglish(locale: Record<string, unknown>): boolean {
  const blob = [locale.locale, locale.localized_language, locale.language, locale.lang]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
  return /\ben(?:[-_]|$|\s)|english/i.test(blob)
}

function facebookLocaleCode(loc: Record<string, unknown>): string | null {
  const blob = [loc.locale, loc.localized_language, loc.language, loc.lang]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
  if (/\benglish\b/i.test(blob)) return 'en'
  const code = blob.match(/\b([a-z]{2})(?:[-_][a-zA-Z]{2})?\b/)
  return code ? code[1].toLowerCase() : null
}

/** Spoken tracks with a language code, for the watch hint. The post text uses {@link facebookSpokenCaption}. */
function facebookSpokenTracks(r: Record<string, unknown>): Array<{ code: string | null; text: string }> {
  const locales = Array.isArray(r.video_available_captions_locales) ? r.video_available_captions_locales : []
  const tracks: Array<{ code: string | null; text: string }> = []
  for (const locale of locales) {
    if (!locale || typeof locale !== 'object') continue
    const loc = locale as Record<string, unknown>
    const captions = loc.captions_text
    if (typeof captions !== 'string' || !captions.trim()) continue
    const spoken = facebookCaptionFromSrt(captions)
    if (spoken && !isThinFacebookCaption(spoken)) tracks.push({ code: facebookLocaleCode(loc), text: spoken })
  }
  return tracks
}

/**
 * ENG-1930 — the spoken captions to hand the watch. One track is that video's. Several tracks are
 * used only when the written post is in one of those languages. Anything else is left off: an
 * English translation of a post we cannot read would be the wrong hint.
 */
function facebookSpokenHint(r: Record<string, unknown>): string {
  const tracks = facebookSpokenTracks(r)
  if (tracks.length === 0) return ''
  if (tracks.length === 1) return tracks[0].text
  const written = facebookWrittenCaption(r)
  const wanted = written ? titleLanguage(written) : null
  if (!wanted) return ''
  return tracks.find((track) => track.code === wanted)?.text ?? ''
}

function facebookSpokenCaption(r: Record<string, unknown>, englishOnly: boolean): string {
  const locales = Array.isArray(r.video_available_captions_locales) ? r.video_available_captions_locales : []
  for (const locale of locales) {
    if (!locale || typeof locale !== 'object') continue
    const loc = locale as Record<string, unknown>
    if (englishOnly && !facebookLocaleIsEnglish(loc)) continue
    const captions = loc.captions_text
    if (typeof captions !== 'string' || !captions.trim()) continue
    const spoken = facebookCaptionFromSrt(captions)
    if (spoken && !isThinFacebookCaption(spoken)) return spoken
  }
  return ''
}

function facebookTextFromRow(r: Record<string, unknown>): string {
  const written = facebookWrittenCaption(r)
  if (written) return written
  const english = facebookSpokenCaption(r, true)
  if (english) return english
  const anySpoken = facebookSpokenCaption(r, false)
  if (anySpoken) return anySpoken
  const title = typeof r.postTitle === 'string' ? r.postTitle.trim() : ''
  return title && !isThinFacebookCaption(title) ? title : ''
}

function facebookPageNameFromRow(r: Record<string, unknown>): string {
  const user = r.user && typeof r.user === 'object' ? (r.user as Record<string, unknown>) : null
  const owner = r.owner && typeof r.owner === 'object' ? (r.owner as Record<string, unknown>) : null
  const candidates = [r.pageName, user?.name, owner?.name, r.author]
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue
    const name = candidate.trim()
    if (name && !FACEBOOK_PLACEHOLDER_PAGE_NAMES.has(name.toLowerCase())) return name
  }
  return ''
}

/** Read one posts-scraper row into our shape. Photo rows (2026-09-21) and video `/posts/` rows (ENG-1118). */
export function parseFacebookPostItem(row: unknown, requestedUrl: string): FacebookPost | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  // Comments-scraper rows are not the post. A comment whose text is "Saya" must not become the caption.
  if (typeof r.commentUrl === 'string' || typeof r.commentId === 'string') return null
  const text = facebookTextFromRow(r)
  const pageName = facebookPageNameFromRow(r)
  const images = facebookImagesFromRow(r)
  const video = r.video && typeof r.video === 'object' ? (r.video as Record<string, unknown>) : null
  const hasVideo = (typeof video?.id === 'string' && video.id.length > 0)
    || (typeof r.videoId === 'string' && r.videoId.length > 0)
    || r.__typename === 'Video'
  let postedAt: string | undefined
  if (typeof r.time === 'string' && r.time) postedAt = r.time
  else if (typeof r.creation_time === 'number' && Number.isFinite(r.creation_time)) postedAt = new Date(r.creation_time * 1000).toISOString()
  else if (typeof r.publish_time === 'number' && Number.isFinite(r.publish_time)) postedAt = new Date(r.publish_time * 1000).toISOString()
  if (!text && images.length === 0 && !hasVideo) return null
  const postUrl = facebookHttpsUrl(r.facebookUrl) ?? requestedUrl
  const spokenCaptions = facebookSpokenHint(r)
  return {
    ...(text ? { text: text.slice(0, 2_000) } : {}),
    ...(spokenCaptions ? { spokenCaptions: spokenCaptions.slice(0, 20_000) } : {}),
    ...(pageName ? { pageName } : {}),
    ...(postedAt ? { postedAt } : {}),
    images,
    hasVideo,
    postUrl,
  }
}

/**
 * Fetch ONE Facebook post's row through the posts actor. Null on any failure — the caller's honest
 * refusal is the floor. The spend is recorded BEFORE the rows are judged.
 */
export async function fetchFacebookPost(url: string, sink?: CostSink, deadline: StageDeadline = {}): Promise<FacebookPost | null> {
  if (!isApifyConfigured()) return null
  const budget = paidRunBudget(RESOLVE_WAIT_SECS * 1000, RESOLVE_WAIT_SECS, deadline.deadlineAt, APIFY_SETTLE_RESERVE_MS)
  if (!budget) return null
  try {
    const run = await runActorBounded(
      FACEBOOK_POST_ACTOR,
      { startUrls: [{ url }], resultsLimit: 1, captionText: true },
      { timeoutSecs: budget.timeoutSecs, waitMs: budget.waitMs, maxChargeUsd: SINGLE_POST_MAX_CHARGE_USD },
    )
    await recordApifyCost(sink, run, 'facebook_post_fetch')
    if (!run.datasetId || run.status !== 'SUCCEEDED') {
      console.warn(`[social-post-media] facebook post run ${run.runId} ended ${run.status}`)
      return null
    }
    const items = await fetchDatasetItems(run.datasetId)
    const post = parseFacebookPostItem(items[0], url)
    if (!post) console.warn(`[social-post-media] facebook post row unreadable (${items.length} rows) for ${url}`)
    return post
  } catch (err) {
    console.warn('[social-post-media] facebook post fetch failed', { url, error: err instanceof Error ? err.message : String(err) })
    return null
  }
}

const MONID_WAIT_MS = 45_000
/** `downloadBoundedVideo`'s own limit, which a deadline only ever shortens. */
const VIDEO_DOWNLOAD_CAP_MS = 90_000

/** ENG-1927 — a watch's one deadline (epoch ms). Absent, every stage keeps its own fixed limit. */
export interface StageDeadline {
  deadlineAt?: number
}

/** A backup read through Monid: its wait cut to the deadline, or `null` (not started) when too little is left. */
function monidWaitMs(deadline: StageDeadline): number | null {
  return stageBudgetMs(MONID_WAIT_MS, deadline.deadlineAt, MONID_RESERVE_MS)
}

/**
 * ENG-1118 — second source after Apify. Comments-scraper is the Facebook-by-URL endpoint Monid
 * lists; we only keep a row that parses as the post itself.
 */
export async function fetchFacebookPostViaMonid(url: string, deadline: StageDeadline = {}): Promise<FacebookPost | null> {
  const waitMs = monidWaitMs(deadline)
  if (waitMs === null) return null
  const output = await runMonidJson({
    provider: 'apify',
    endpoint: '/apify/facebook-comments-scraper',
    input: { body: { startUrls: [{ url }], resultsLimit: 1, includeNestedComments: false } },
    waitMs,
    label: 'facebook',
  })
  if (!output) return null
  for (const row of monidRows(output)) {
    const post = parseFacebookPostItem(row, url)
    if (post && (post.text || post.images.length > 0)) return post
  }
  return null
}

function unwrapMonidPayload(output: unknown): unknown {
  let cur = output
  for (let i = 0; i < 5; i += 1) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) break
    const o = cur as Record<string, unknown>
    const next = o.data ?? o.media ?? o.aweme_detail ?? o.result ?? o.post
    if (next && typeof next === 'object') {
      cur = next
      continue
    }
    break
  }
  return cur
}

function captionFromUnknown(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (!value || typeof value !== 'object') return ''
  const r = value as Record<string, unknown>
  if (typeof r.caption === 'string' && r.caption.trim()) return r.caption.trim()
  if (r.caption && typeof r.caption === 'object') {
    const nested = (r.caption as Record<string, unknown>).text
    if (typeof nested === 'string' && nested.trim()) return nested.trim()
  }
  for (const key of ['text', 'desc', 'title', 'description'] as const) {
    if (typeof r[key] === 'string' && (r[key] as string).trim()) return (r[key] as string).trim()
  }
  // ENG-2357 — TikHub's Instagram post: `edge_media_to_caption.edges[0].node.text` (recorded fixture).
  const edges = r.edge_media_to_caption && typeof r.edge_media_to_caption === 'object'
    ? (r.edge_media_to_caption as Record<string, unknown>).edges
    : undefined
  const node = Array.isArray(edges) && edges[0] && typeof edges[0] === 'object' ? (edges[0] as Record<string, unknown>).node : undefined
  if (node && typeof node === 'object') {
    const text = (node as Record<string, unknown>).text
    if (typeof text === 'string' && text.trim()) return text.trim()
  }
  return ''
}

function authorFromUnknown(value: unknown): string {
  if (!value || typeof value !== 'object') return ''
  const r = value as Record<string, unknown>
  const user = r.user && typeof r.user === 'object' ? (r.user as Record<string, unknown>) : null
  const author = r.author && typeof r.author === 'object' ? (r.author as Record<string, unknown>) : null
  const authorMeta = r.authorMeta && typeof r.authorMeta === 'object' ? (r.authorMeta as Record<string, unknown>) : null
  // ENG-2357 — TikHub's Instagram post names its author as `owner.username` (recorded fixture).
  const owner = r.owner && typeof r.owner === 'object' ? (r.owner as Record<string, unknown>) : null
  for (const candidate of [
    r.ownerUsername, r.username, r.unique_id, r.uniqueId,
    user?.username, user?.unique_id, author?.unique_id, author?.username, author?.name,
    authorMeta?.name, owner?.username,
  ]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim().replace(/^@+/, '')
  }
  return ''
}

function collectHttpsUrls(value: unknown, into: string[], depth = 0): void {
  if (into.length >= MAX_CAROUSEL_SLIDES || depth > 8 || value == null) return
  if (typeof value === 'string') {
    if (value.startsWith('https://') && !into.includes(value)) into.push(value)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectHttpsUrls(item, into, depth + 1)
    return
  }
  if (typeof value === 'object') {
    for (const nested of Object.values(value as Record<string, unknown>)) collectHttpsUrls(nested, into, depth + 1)
  }
}

function instagramHttpsOnCdn(url: string): boolean {
  return hostMatchesSuffixes(url, INSTAGRAM_MEDIA_HOST_SUFFIXES, { httpsOnly: true })
}

/** TikHub `fetch_post_by_url` → the same SocialPostMedia shape Apify yields. */
export function parseInstagramMonidMedia(output: unknown, requestedUrl: string): SocialPostMedia | null {
  const payload = unwrapMonidPayload(output)
  const caption = captionFromUnknown(payload) || captionFromUnknown(output)
  const author = authorFromUnknown(payload) || authorFromUnknown(output)
  const urls: string[] = []
  collectHttpsUrls(payload, urls)
  const images = urls.filter((u) => instagramHttpsOnCdn(u) && !/\.mp4(\?|$)/i.test(u)).slice(0, MAX_CAROUSEL_SLIDES)
  const videoUrl = urls.find((u) => instagramHttpsOnCdn(u) && /\.mp4(\?|$)/i.test(u))
    ?? urls.find((u) => instagramHttpsOnCdn(u) && /video/i.test(u))
  if (images.length === 0 && !caption && !videoUrl) return null
  const imageUrl = images[0] ?? ''
  const slides: SocialPostSlide[] = images.map((url, i) => ({ index: i + 1, kind: 'image' as const, url }))
  const kind: SocialPostMedia['kind'] = videoUrl ? 'video' : slides.length > 1 ? 'carousel' : 'image'
  const postedAt = payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).timestamp === 'string'
    ? (payload as Record<string, unknown>).timestamp as string
    : undefined
  void requestedUrl
  return {
    imageUrl,
    ...(caption ? { caption: caption.slice(0, 2_000) } : {}),
    ...(author ? { authorHandle: `@${author}` } : {}),
    slides,
    kind,
    ...(postedAt ? { postedAt } : {}),
  }
}

export async function fetchInstagramPostViaMonid(url: string): Promise<SocialPostMedia | null> {
  const output = await runMonidJson({
    provider: 'tikhub',
    endpoint: '/api/v1/instagram/v1/fetch_post_by_url',
    input: { query: { post_url: url } },
    waitMs: MONID_WAIT_MS,
    label: 'instagram',
  })
  if (!output) return null
  return parseInstagramMonidMedia(output, url)
}

export interface InstagramMonidVideo {
  videoUrl: string
  /** ENG-2357 — the separate sound file, joined only when `videoUrl` downloads silent. */
  audioUrl?: string
  postUrl: string
  ownerHandle?: string
  caption?: string
}

const XML_ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }

/**
 * ENG-2357 — the sound file in TikHub's `video_dash_manifest`: the first `<BaseURL>` of the
 * `contentType="audio"` AdaptationSet (fixtures/instagram-monid-reel-separate-audio.json). The
 * manifest's video sets are picture-only, so this is the only place TikHub names the sound. PURE.
 */
export function dashAudioUrl(manifest: unknown): string | undefined {
  if (typeof manifest !== 'string') return undefined
  for (const set of manifest.match(/<AdaptationSet\b[\s\S]*?<\/AdaptationSet>/g) ?? []) {
    if (!/^<AdaptationSet\b[^>]*\bcontentType="audio"/.test(set)) continue
    const base = /<BaseURL>([^<]+)<\/BaseURL>/.exec(set)?.[1]
    const url = base?.trim().replace(/&(amp|lt|gt|quot|apos);/g, (entity) => XML_ENTITIES[entity] ?? entity)
    if (url && instagramHttpsOnCdn(url)) return url
  }
  return undefined
}

/**
 * TikHub `fetch_post_by_url` (via Monid) for a reel. ENG-2357 — the picture is the recorded
 * `video_url` (else a `video_versions[].url`), a progressive file that usually carries its sound;
 * `audioUrl` is the DASH manifest's separate sound file, for a reel whose `video_url` is silent.
 */
export function parseInstagramMonidVideo(output: unknown, requestedUrl: string): InstagramMonidVideo | null {
  const payload = unwrapMonidPayload(output)
  const record = payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {}
  const dash = record.dash_info && typeof record.dash_info === 'object' ? (record.dash_info as Record<string, unknown>) : {}
  const audioUrl = dashAudioUrl(record.video_dash_manifest) ?? dashAudioUrl(dash.video_dash_manifest)
  const versions = Array.isArray(record.video_versions) ? record.video_versions : []
  const named = [record.video_url, ...versions.map((v) => (v && typeof v === 'object' ? (v as Record<string, unknown>).url : undefined))]
    .find((u): u is string => typeof u === 'string' && u !== audioUrl && instagramHttpsOnCdn(u))
  const urls: string[] = []
  if (!named) collectHttpsUrls(payload, urls)
  const videoUrl = named
    ?? urls.find((u) => u !== audioUrl && instagramHttpsOnCdn(u) && (/\.mp4(\?|$)/i.test(u) || /video/i.test(u)))
    ?? urls.find((u) => u !== audioUrl && instagramHttpsOnCdn(u) && !/\.(jpg|jpeg|png|webp)(\?|$)/i.test(u) && /fbcdn|cdninstagram/i.test(u) && /\/v\//i.test(u))
  if (!videoUrl) return null
  const caption = captionFromUnknown(payload) || captionFromUnknown(output)
  const ownerHandle = authorFromUnknown(payload) || authorFromUnknown(output)
  return {
    videoUrl,
    ...(audioUrl ? { audioUrl } : {}),
    postUrl: requestedUrl,
    ...(ownerHandle ? { ownerHandle } : {}),
    ...(caption ? { caption: caption.slice(0, 2_000) } : {}),
  }
}

async function fetchInstagramVideoViaMonid(url: string, deadline: StageDeadline = {}): Promise<InstagramMonidVideo | null> {
  const waitMs = monidWaitMs(deadline)
  if (waitMs === null) return null
  const output = await runMonidJson({
    provider: 'tikhub',
    endpoint: '/api/v1/instagram/v1/fetch_post_by_url',
    input: { query: { post_url: url } },
    waitMs,
    label: 'instagram-video',
  })
  if (!output) return null
  return parseInstagramMonidVideo(output, url)
}

/** CDN hosts a Monid TikTok row may name. Apify downloads stay on `api.apify.com`. */
export const TIKTOK_CDN_HOST_SUFFIXES = ['tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokv.com'] as const

function tiktokHttpsOnCdn(url: string): boolean {
  return hostMatchesSuffixes(url, TIKTOK_CDN_HOST_SUFFIXES, { httpsOnly: true })
}

/** A TikTok sound track (`mime_type=audio_mpeg`, `.mp3`) sits on the same CDN path shape as the video. */
function isTikTokAudioUrl(url: string): boolean {
  return /mime_type=audio/i.test(url) || /\.mp3(\?|$)/i.test(url)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/**
 * ENG-1368 — TikHub `fetch_one_video_by_share_url` (via Monid) returns TikTok's app record:
 * `{ aweme_detail: { desc, create_time, author.unique_id, video: { play_addr_h264, play_addr,
 * bit_rate[], duration (ms) }, image_post_info } }`. Measured 16 Oct: `play_addr_h264` is the
 * no-watermark H.264 copy (576×1024 with sound); every `bit_rate[]` gear was H.265 (`is_bytevc1: 1`)
 * and the music track's URL also sits on the CDN under `/video/tos/`, so the generic URL walk below
 * would take the wrong file. Null when the record is a photo post or names no CDN video.
 */
function parseTikHubAweme(detail: Record<string, unknown>, requestedUrl: string): TikTokVideo | null {
  if (detail.image_post_info != null) return null
  const video = asRecord(detail.video)
  if (!video) return null
  let videoUrl: string | undefined
  for (const key of ['play_addr_h264', 'play_addr'] as const) {
    const list = asRecord(video[key])?.url_list
    if (!Array.isArray(list)) continue
    videoUrl = list.find((u): u is string => typeof u === 'string' && tiktokHttpsOnCdn(u) && !isTikTokAudioUrl(u))
    if (videoUrl) break
  }
  if (!videoUrl) return null
  const caption = typeof detail.desc === 'string' ? detail.desc.trim() : ''
  const handle = authorFromUnknown(detail)
  const id = typeof detail.aweme_id === 'string' && /^\d+$/.test(detail.aweme_id) ? detail.aweme_id : ''
  const created = typeof detail.create_time === 'number' && detail.create_time > 0 ? new Date(detail.create_time * 1000) : null
  const durationMs = typeof video.duration === 'number' && Number.isFinite(video.duration) ? video.duration : 0
  return {
    videoUrl,
    postUrl: handle && id ? `https://www.tiktok.com/@${handle}/video/${id}` : requestedUrl,
    ...(caption ? { caption: caption.slice(0, 2_000) } : {}),
    ...(handle ? { authorHandle: `@${handle}` } : {}),
    ...(durationMs > 0 ? { durationSeconds: Math.round(durationMs / 100) / 10 } : {}),
    ...(created && !Number.isNaN(created.getTime()) ? { postedAt: created.toISOString() } : {}),
  }
}

export function parseTikTokMonidVideo(output: unknown, requestedUrl: string): TikTokVideo | null {
  const root = asRecord(output)
  const detail = asRecord(root?.aweme_detail) ?? asRecord(asRecord(root?.data)?.aweme_detail)
  if (detail) return parseTikHubAweme(detail, requestedUrl)
  const payload = unwrapMonidPayload(output)
  if (payload && typeof payload === 'object' && (payload as Record<string, unknown>).isSlideshow === true) return null
  const urls: string[] = []
  collectHttpsUrls(payload, urls)
  const videoUrl = urls.find((u) => tiktokHttpsOnCdn(u) && !isTikTokAudioUrl(u) && (/\.mp4(\?|$)/i.test(u) || /\/video\//i.test(u) || /tos\//i.test(u)))
    ?? urls.find((u) => tiktokHttpsOnCdn(u) && !isTikTokAudioUrl(u) && !/\.(jpg|jpeg|png|webp|vtt)(\?|$)/i.test(u))
  if (!videoUrl) return null
  const caption = captionFromUnknown(payload) || captionFromUnknown(output)
  const author = authorFromUnknown(payload) || authorFromUnknown(output)
  const r = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
  const postUrl = typeof r.webVideoUrl === 'string' && r.webVideoUrl.startsWith('https://') ? r.webVideoUrl : requestedUrl
  return {
    videoUrl,
    postUrl,
    ...(caption ? { caption: caption.slice(0, 2_000) } : {}),
    ...(author ? { authorHandle: `@${author}` } : {}),
  }
}

/**
 * ENG-1368 — the backup reader is TikHub (0.1¢ a read). MrScraper's `/tiktok/video` ran out of
 * quota on 16 Oct ("token limit 302126/300000") and production's last read through it failed.
 */
export async function fetchTikTokPostViaMonid(url: string, deadline: StageDeadline = {}): Promise<TikTokVideo | null> {
  const waitMs = monidWaitMs(deadline)
  if (waitMs === null) return null
  const output = await runMonidJson({
    provider: 'tikhub',
    endpoint: '/api/v1/tiktok/app/v3/fetch_one_video_by_share_url',
    input: { query: { share_url: url } },
    waitMs,
    label: 'tiktok',
  })
  if (!output) return null
  return parseTikTokMonidVideo(output, url)
}

/** Captions from Monid when Gemini cannot fetch the YouTube URL itself. */
export function youtubeTranscriptFromMonid(output: unknown): string | null {
  const texts: string[] = []
  const take = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) texts.push(value.trim())
  }
  const walkRow = (row: unknown) => {
    if (typeof row === 'string') {
      take(row)
      return
    }
    if (!row || typeof row !== 'object') return
    const r = row as Record<string, unknown>
    take(r.transcript)
    take(r.text)
    take(r.captions_text)
    for (const key of ['transcript', 'captions', 'segments', 'items'] as const) {
      const arr = r[key]
      if (!Array.isArray(arr)) continue
      for (const part of arr) {
        if (typeof part === 'string') take(part)
        else if (part && typeof part === 'object') {
          const p = part as Record<string, unknown>
          take(p.text)
          take(p.transcript)
        }
      }
    }
  }
  for (const row of monidRows(output)) walkRow(unwrapMonidPayload(row))
  if (texts.length === 0) walkRow(unwrapMonidPayload(output))
  const joined = texts.join(' ').replace(/\s+/g, ' ').trim()
  return joined ? joined.slice(0, 20_000) : null
}

export async function fetchYouTubeTranscriptViaMonid(url: string, deadline: StageDeadline = {}): Promise<string | null> {
  const waitMs = monidWaitMs(deadline)
  if (waitMs === null) return null
  const output = await runMonidJson({
    provider: 'apify',
    endpoint: '/starvibe/youtube-video-transcript',
    input: { body: { youtube_url: url, language: 'en' } },
    waitMs,
    label: 'youtube',
  })
  if (!output) return null
  return youtubeTranscriptFromMonid(output)
}

/**
 * One slide of a carousel, in the order Instagram shows them. ENG-567: measured 2026-09-07 against
 * five live carousels — `childPosts[]` carries every slide, distinct, in order, and `childPosts[0]`
 * is the cover (`displayUrl`). A video slide has a `videoUrl`; it is named here so the reader can
 * say "slide 4 is a video" instead of describing its poster frame as if it were the slide.
 */
export type SocialPostSlide =
  | { index: number; kind: 'image'; url: string }
  | { index: number; kind: 'video'; posterUrl?: string; durationSeconds?: number }

export interface SocialPostMedia {
  /** Direct URL of the post's image — what the vision reader and the reference path consume. */
  imageUrl: string
  /** The post's caption, when present. Context only; never treated as a source. */
  caption?: string
  /** `@handle` of the author, when present. */
  authorHandle?: string
  /**
   * Every slide in order. A single-image post is one slide; a carousel ("Sidecar") is all of them.
   * `slides[0]` is always the cover that `imageUrl` names.
   */
  slides: SocialPostSlide[]
  /**
   * ENG-777 — what the post IS, read off the actor row (`type: Image | Sidecar | Video`, or a
   * `videoUrl`). Decided BEFORE anything is charged: a `/p/…` link is a photo, a carousel or a video
   * and only the row can tell, so the research path resolves first and watches only a video.
   */
  kind: 'image' | 'carousel' | 'video'
  /** ISO 8601 post time, when the row carries one — the source's `published_date`. */
  postedAt?: string
}

/** Instagram carousels cap at 20 slides; anything past that is not a carousel we recognise. */
export const MAX_CAROUSEL_SLIDES = 20

/** Read `childPosts[]` (a Sidecar) into ordered slides. Non-throwing; an odd row yields no children. */
export function carouselSlidesFrom(row: unknown, coverUrl: string): SocialPostSlide[] {
  const cover: SocialPostSlide = { index: 1, kind: 'image', url: coverUrl }
  if (!row || typeof row !== 'object') return [cover]
  const children = (row as Record<string, unknown>).childPosts
  if (!Array.isArray(children) || children.length < 2) return [cover]
  const slides: SocialPostSlide[] = []
  for (const child of children.slice(0, MAX_CAROUSEL_SLIDES)) {
    if (!child || typeof child !== 'object') continue
    const c = child as Record<string, unknown>
    const index = slides.length + 1
    const display = typeof c.displayUrl === 'string' && c.displayUrl.startsWith('http') ? c.displayUrl : undefined
    if (typeof c.videoUrl === 'string' && c.videoUrl) {
      slides.push({
        index,
        kind: 'video',
        ...(display ? { posterUrl: display } : {}),
        ...(typeof c.videoDuration === 'number' && Number.isFinite(c.videoDuration) ? { durationSeconds: c.videoDuration } : {}),
      })
    } else if (display) {
      slides.push({ index, kind: 'image', url: display })
    }
  }
  return slides.length >= 2 ? slides : [cover]
}

/**
 * ENG-777 — an Instagram `/p/<code>` link: a photo, a carousel, or (rarely) a video. Reels and IGTV
 * links are videos by construction and keep the watch-first order; only this shape is resolved first.
 */
export function isInstagramPhotoPostUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return /(^|\.)instagram\.com$/.test(u.hostname.toLowerCase()) && /^\/p\/[^/]+/.test(u.pathname)
  } catch {
    return false
  }
}

/**
 * ENG-787 — an Instagram REEL / IGTV link (`/reel/`, `/reels/`, `/tv/`, `/share/reel/`, or the
 * owner-prefixed `/<handle>/reel/`). Refused as a style before anything is paid for: a reel is a
 * video, and a video is not a carousel style.
 */
export function isInstagramReelUrl(url: string): boolean {
  try {
    const u = new URL(url)
    if (!/(^|\.)instagram\.com$/.test(u.hostname.toLowerCase())) return false
    const segments = u.pathname.split('/').filter(Boolean).map((segment) => segment.toLowerCase())
    if (['reel', 'reels', 'tv'].includes(segments[0] ?? '')) return true
    if (segments[0] === 'share' && ['reel', 'reels', 'tv'].includes(segments[1] ?? '')) return true
    return segments.length >= 3 && ['reel', 'reels', 'tv'].includes(segments[1])
  } catch {
    return false
  }
}

/** `https://www.instagram.com/p/<code>/` — one spelling for a post link, whatever was pasted. */
export function canonicalInstagramPostUrl(url: string): string | null {
  try {
    const u = new URL(/^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`)
    if (!/(^|\.)instagram\.com$/.test(u.hostname.toLowerCase())) return null
    const match = /^\/(?:[^/]+\/)?p\/([^/?#]+)/.exec(u.pathname)
    return match ? `https://www.instagram.com/p/${match[1]}/` : null
  } catch {
    return null
  }
}

export { SOCIAL_READ_UNCONFIGURED, socialVendorsConfigured } from './monid-run'

/** True for a social POST url we can attempt to resolve: Instagram (KTD22), Threads (ENG-774), Facebook (ENG-773). */
export function isResolvableSocialPost(url: string): boolean {
  if (!isSocialHost(url)) return false
  if (isThreadsHost(url)) return threadsPostRef(url) !== null
  // ENG-773 — a Facebook POST (not a video: those are watched, and a page is not a post).
  if (isFacebookHost(url)) return isFacebookPostUrl(url)
  try {
    const u = new URL(url)
    if (!/(^|\.)instagram\.com$/.test(u.hostname.toLowerCase())) return false
    // `/p/<code>`, `/reel/<code>`, `/tv/<code>` — a post. A bare profile is not.
    return /^\/(p|reel|reels|tv)\/[^/]+/.test(u.pathname)
  } catch {
    return false
  }
}

/** The first usable image URL on an actor result row. Non-throwing. */
function firstImageUrl(row: unknown): string | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  const direct = typeof r.displayUrl === 'string' ? r.displayUrl : null
  if (direct) return direct
  // A carousel ("Sidecar") carries every slide; the FIRST is the one the operator saw as the cover,
  // which is what "recreate this style" refers to.
  if (Array.isArray(r.images)) {
    const first = r.images.find((i): i is string => typeof i === 'string' && i.startsWith('http'))
    if (first) return first
  }
  return null
}

function socialPostMediaFromInstagramRow(row: unknown): SocialPostMedia | null {
  const r = (row ?? {}) as Record<string, unknown>
  const imageUrl = firstImageUrl(row) ?? ''
  const caption = typeof r.caption === 'string' ? r.caption.trim() : captionFromUnknown(r)
  if (!imageUrl && !caption) return null
  const slides = imageUrl ? carouselSlidesFrom(row, imageUrl) : []
  const kind: SocialPostMedia['kind'] =
    r.type === 'Video' || (typeof r.videoUrl === 'string' && r.videoUrl.length > 0)
      ? 'video'
      : r.type === 'Sidecar' || slides.length > 1
        ? 'carousel'
        : 'image'
  const author = typeof r.ownerUsername === 'string' ? r.ownerUsername : authorFromUnknown(r)
  return {
    imageUrl,
    ...(caption ? { caption: caption.slice(0, 2_000) } : {}),
    ...(author ? { authorHandle: `@${author.replace(/^@+/, '')}` } : {}),
    slides,
    kind,
    ...(typeof r.timestamp === 'string' && r.timestamp ? { postedAt: r.timestamp } : {}),
  }
}

/**
 * Resolve one social post to its cover image. Returns null on ANY failure — an unresolvable
 * reference must degrade to the existing honest refusal, never throw into the turn.
 */
export async function resolveSocialPostMedia(
  url: string,
  /** ENG-777 — the workspace cost ledger, as the clip fetch takes. Absent for the reference path. */
  sink?: CostSink,
  /**
   * ENG-2444 phase 2c — the carousel photo desk's time box: the Apify run fits inside `deadlineAt` (none is started
   * with too little left), and `backup: false` skips the Monid backup reads. Absent: today's limits and backups.
   */
  options: StageDeadline & { backup?: false } = {},
): Promise<SocialPostMedia | null> {
  if (!isResolvableSocialPost(url)) return null

  // ENG-774 — a Threads post resolves through its public embed page: no Apify run, no cost. Its
  // photos are the slides and its text the caption, so read_image_url and the research post path
  // (ENG-777) read a Threads post exactly as they read an Instagram one.
  if (isThreadsHost(url)) {
    const result = await fetchThreadsPost(url)
    if (!result.ok || result.post.images.length === 0) return null
    const { post } = result
    return {
      imageUrl: post.images[0],
      ...(post.text ? { caption: post.text.slice(0, 2_000) } : {}),
      ...(post.authorHandle ? { authorHandle: `@${post.authorHandle}` } : {}),
      slides: post.images.map((imageUrl, i) => ({ index: i + 1, kind: 'image' as const, url: imageUrl })),
      kind: post.images.length > 1 ? 'carousel' : 'image',
    }
  }

  // ENG-773 — a Facebook post through the posts actor: its photos are the slides and its text the
  // caption, exactly the Instagram shape, so read_image_url and the research post path read it the
  // same way. A post with no photo resolves to nothing (there is no image to look at); a row that
  // is really a video is named so the caller can route it to the watch path.
  if (isFacebookHost(url)) {
    // ENG-1118 — Apify first (posts scraper, including video `/posts/` rows). Monid only if Apify
    // returned nothing usable. Never fetch facebook.com itself as an image.
    let post = await fetchFacebookPost(url, sink, { deadlineAt: options.deadlineAt })
    if (options.backup !== false && (!post || (!post.text && post.images.length === 0))) {
      const viaMonid = await fetchFacebookPostViaMonid(url)
      if (viaMonid) post = viaMonid
    }
    if (!post) return null
    if (post.images.length === 0) {
      if (post.text) {
        return {
          imageUrl: '',
          caption: post.text,
          ...(post.pageName ? { authorHandle: post.pageName } : {}),
          slides: [],
          kind: post.hasVideo ? 'video' : 'image',
          ...(post.postedAt ? { postedAt: post.postedAt } : {}),
        }
      }
      if (post.hasVideo) {
        console.warn(`[social-post-media] ${url} is a Facebook video with no caption or preview`)
      }
      return null
    }
    return {
      imageUrl: post.images[0],
      ...(post.text ? { caption: post.text } : {}),
      ...(post.pageName ? { authorHandle: post.pageName } : {}),
      slides: post.images.map((imageUrl, i) => ({ index: i + 1, kind: 'image' as const, url: imageUrl })),
      kind: post.hasVideo ? 'video' : post.images.length > 1 ? 'carousel' : 'image',
      ...(post.postedAt ? { postedAt: post.postedAt } : {}),
    }
  }

  let media: SocialPostMedia | null = null
  // ENG-2444 phase 2c — under a deadline, the run's wait and timeout fit inside it (null: too little left to start).
  const budget = options.deadlineAt === undefined
    ? { timeoutSecs: RESOLVE_WAIT_SECS, waitMs: RESOLVE_WAIT_SECS * 1000 }
    : paidRunBudget(RESOLVE_WAIT_SECS * 1000, RESOLVE_WAIT_SECS, options.deadlineAt, APIFY_SETTLE_RESERVE_MS)
  if (isApifyConfigured() && budget) {
    try {
      // BOUNDED — see the module note. `runActorBounded` carries the actor's own timeout, OUR poll
      // deadline, the cost cap, AND an `abort()` when the deadline passes, which the `.call()` this
      // used to make could not do: a slow run was abandoned but kept billing.
      const run = await runActorBounded(
        POST_ACTOR,
        { directUrls: [url], resultsType: 'posts', resultsLimit: 1, addParentData: false },
        { timeoutSecs: budget.timeoutSecs, waitMs: budget.waitMs, maxChargeUsd: SINGLE_POST_MAX_CHARGE_USD },
      )

      // Record the spend BEFORE judging the rows: a run that produced nothing usable still billed.
      await recordApifyCost(sink, run, 'social_post_resolve')
      if (run.datasetId && run.status === 'SUCCEEDED') {
        const items = await fetchDatasetItems(run.datasetId)
        media = socialPostMediaFromInstagramRow(items[0])
      }
    } catch (err) {
      console.warn('[social-post-media] resolve failed', {
        url,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  if (options.backup !== false && (!media || (!media.imageUrl && !media.caption))) {
    const viaMonid = await fetchInstagramPostViaMonid(url)
    if (viaMonid) media = viaMonid
  }
  return media
}

/* ────────────────────────── ENG-83: which video links we can watch ────────────────────────── */

export type WatchPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'x'

export type WatchTarget =
  | {
      ok: true
      platform: WatchPlatform
      /** Normalised URL. For a TikTok short link this is the SHORT link until resolved. */
      url: string
      /** A `vm.`/`vt.`/`/t/` TikTok link that must be followed to the real post before anything else. */
      needsResolve?: boolean
    }
  | { ok: false; code: 'invalid_url' | 'bad_host'; message: string }

/** TikTok's own hosts. Subdomain-inclusive like the YouTube set; a lookalike fails closed. */
export const TIKTOK_HOSTS: ReadonlySet<string> = new Set([
  'tiktok.com',
  'www.tiktok.com',
  'm.tiktok.com',
  'vm.tiktok.com',
  'vt.tiktok.com',
])

/** `/@handle/video/<id>`, `/video/<id>`, `/v/<id>` — one post. A profile or a tag page is not. */
export function isTikTokPostUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (!TIKTOK_HOSTS.has(parsed.hostname.toLowerCase())) return false
    return /^\/(?:@[^/]+\/)?(?:video|v)\/\d+/.test(parsed.pathname)
  } catch {
    return false
  }
}

/** The shapes TikTok's own "Copy link" produces: `vm.`/`vt.` hosts, and `/t/<code>` on the apex. */
export function isTikTokShortLink(url: string): boolean {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    if (!TIKTOK_HOSTS.has(host)) return false
    if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com') return parsed.pathname.length > 1
    return /^\/t\/[^/]+/.test(parsed.pathname)
  } catch {
    return false
  }
}

/**
 * Decide which platform a pasted video link belongs to, for FREE, before any spend. The message on
 * refusal is operator-facing.
 */
export function classifyWatchUrl(raw: string): WatchTarget {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return { ok: false, code: 'invalid_url', message: 'A video URL is required.' }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, code: 'invalid_url', message: 'That is not a valid URL.' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, code: 'invalid_url', message: 'The URL must start with http:// or https://.' }
  }

  const youtube = validateYouTubeUrl(trimmed)
  if (youtube.ok) return { ok: true, platform: 'youtube', url: youtube.url }

  const host = parsed.hostname.toLowerCase()
  if (TIKTOK_HOSTS.has(host)) {
    if (isTikTokPostUrl(trimmed)) return { ok: true, platform: 'tiktok', url: parsed.toString() }
    if (isTikTokShortLink(trimmed)) return { ok: true, platform: 'tiktok', url: parsed.toString(), needsResolve: true }
    return {
      ok: false,
      code: 'bad_host',
      message: 'That is a TikTok profile or page, not one video. Paste the link to a single TikTok video.',
    }
  }
  if (/^(?:www\.|m\.)?instagram\.com$/.test(host.replace(/\.$/, ''))) {
    if (isInstagramPostUrl(trimmed)) return { ok: true, platform: 'instagram', url: parsed.toString() }
    return {
      ok: false,
      code: 'bad_host',
      message: 'That is an Instagram profile, not one post. Paste the link to a single reel or post.',
    }
  }
  // ENG-773 — Facebook. A POST url is claimed too, exactly as an Instagram `/p/` is: the research
  // reader re-routes it to the post path, and the watch path refuses it by name before any spend.
  if (isFacebookHost(trimmed)) {
    if (isFacebookVideoUrl(trimmed) || isFacebookPostUrl(trimmed)) return { ok: true, platform: 'facebook', url: parsed.toString() }
    return {
      ok: false,
      code: 'bad_host',
      message: 'That is a Facebook page, group or short link, not one post or video. Paste the link to a single Facebook reel, video or post (fb.watch short links are not supported yet).',
    }
  }
  return { ok: false, code: 'bad_host', message: unwatchableHostMessage('YouTube, TikTok, Instagram and Facebook', host) }
}

function unwatchableHostMessage(platforms: string, host: string): string {
  return `Only ${platforms} video links can be watched right now (got "${host}").`
}

/**
 * ENG-1170 — a reposted reel's source link: an X post with a video, or anything
 * {@link classifyWatchUrl} reads.
 *
 * ⚠ X is deliberately NOT in `classifyWatchUrl`. That function is also "can chat and research watch
 * this paste", and claiming X there would send every pasted X post — mostly text news — to the paid
 * video reader ahead of the X text adapter, and re-route bare X pastes in chat. Only the reel
 * pipeline (morning top-ups, swaps, chat reels) and `watch_video` ({@link classifyWatchVideoUrl},
 * ENG-1924) read X posts as video.
 */
export function classifyReelSourceUrl(raw: string): WatchTarget {
  const trimmed = (raw ?? '').trim()
  const x = canonicalXStatusUrl(trimmed)
  if (x) return { ok: true, platform: 'x', url: x }
  return classifyWatchUrl(trimmed)
}

/**
 * ENG-1924 — what `watch_video` itself may watch: {@link classifyWatchUrl} plus ONE X post. Like
 * {@link classifyReelSourceUrl} it keeps X out of the shared classifier (see the warning above), so a
 * pasted X text post in chat or research still goes to the X text reader. Whether the post actually
 * HAS a video is not known from the link; the caller reads the post, free, before any charge.
 */
export function classifyWatchVideoUrl(raw: string): WatchTarget {
  const trimmed = (raw ?? '').trim()
  const x = canonicalXStatusUrl(trimmed)
  if (x) return { ok: true, platform: 'x', url: x }
  let host = ''
  try {
    host = new URL(trimmed).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return classifyWatchUrl(trimmed)
  }
  if (X_HOSTS.has(host)) {
    return {
      ok: false,
      code: 'bad_host',
      message: 'That is an X profile or page, not one post. Paste the link to a single X post that has a video.',
    }
  }
  const classified = classifyWatchUrl(trimmed)
  if (!classified.ok && classified.message === unwatchableHostMessage('YouTube, TikTok, Instagram and Facebook', host)) {
    return { ...classified, message: unwatchableHostMessage('YouTube, TikTok, Instagram, Facebook and X', host) }
  }
  return classified
}

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

/**
 * Follow a TikTok short link to the post it names. Every hop is re-validated by `safeFetch`, and
 * the answer counts only if it lands on a TikTok POST — anything else (a profile, an off-host
 * redirect, a login wall) is null.
 */
export async function resolveTikTokShortLink(url: string): Promise<string | null> {
  if (!isTikTokShortLink(url)) return isTikTokPostUrl(url) ? url : null
  let finalUrl: string | null = null
  try {
    const res = await safeFetch(
      url,
      { headers: { 'user-agent': BROWSER_UA, accept: 'text/html' }, signal: AbortSignal.timeout(15_000) },
      { connectTimeIpCheck: true, maxRedirects: 4, onFinalUrl: (u) => { finalUrl = u } },
    )
    await res.body?.cancel().catch(() => undefined)
  } catch {
    return null
  }
  if (!finalUrl) return null
  // TikTok appends tracking to the resolved link; keep the path, drop the query.
  try {
    const clean = new URL(finalUrl)
    clean.search = ''
    clean.hash = ''
    const cleaned = clean.toString()
    return isTikTokPostUrl(cleaned) ? cleaned : null
  } catch {
    return null
  }
}

/* ────────────────────────── ENG-83: fetch one TikTok video through Apify ────────────────────────── */

/** Probe-verified 2026-09-07: `postURLs` + `shouldDownloadVideos` yields the MP4 in the run's KV store. */
export const TIKTOK_ACTOR = 'clockworks/tiktok-scraper'
/** The actor REFUSES a cap under $0.50 (`max-total-charge-usd-below-minimum`), though one post costs ~$0.001. */
export const TIKTOK_RUN_MAX_CHARGE_USD = 0.5
const TIKTOK_RUN_TIMEOUT_SECS = 90
const TIKTOK_WAIT_MS = 100_000
/** The downloaded MP4 lives in Apify's own store, so that is the ONLY host the bytes may come from. */
export const APIFY_MEDIA_HOST_SUFFIXES = ['api.apify.com'] as const
/** Platform captions are a hint; cap what we pull so a hostile VTT cannot balloon the prompt. */
const MAX_CAPTIONS_BYTES = 200 * 1024

export interface TikTokVideo {
  /** Where the bytes are — an `api.apify.com` key-value-store record after `shouldDownloadVideos`. */
  videoUrl: string
  /** The canonical post link, as the actor reports it. */
  postUrl: string
  caption?: string
  authorHandle?: string
  durationSeconds?: number
  /** ISO 8601, from the actor's `createTimeISO`. */
  postedAt?: string
  /** TikTok's own captions (`.vtt`), when the post has them. */
  captionsUrl?: string
}

export type TikTokFetchResult =
  | { ok: true; video: TikTokVideo; runId: string; costUsd: number | null }
  | {
      ok: false
      code: 'unsupported_post' | 'unavailable' | 'vendor_error' | 'indeterminate'
      reason: string
      runId?: string
      costUsd?: number | null
    }

/**
 * Read one actor row into our shape. The keys are the ones the 2026-09-07 recording actually
 * carries (`src/lib/ingest/__tests__/fixtures/tiktok-post.json`), not plausible spellings.
 */
export function parseTikTokItem(row: unknown): { video: TikTokVideo } | { slideshow: true } | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  if (r.isSlideshow === true) return { slideshow: true }
  const meta = (r.videoMeta && typeof r.videoMeta === 'object' ? r.videoMeta : {}) as Record<string, unknown>
  const media = Array.isArray(r.mediaUrls) ? r.mediaUrls.find((m): m is string => typeof m === 'string' && m.startsWith('http')) : undefined
  const videoUrl = media ?? (typeof meta.downloadAddr === 'string' ? meta.downloadAddr : undefined)
  if (!videoUrl) return null
  const postUrl = typeof r.webVideoUrl === 'string' && r.webVideoUrl ? r.webVideoUrl : undefined
  if (!postUrl) return null
  const author = r.authorMeta && typeof r.authorMeta === 'object' ? (r.authorMeta as Record<string, unknown>).name : undefined
  const subtitles = Array.isArray(meta.subtitleLinks) ? (meta.subtitleLinks as Array<Record<string, unknown>>) : []
  const english = subtitles.find((s) => typeof s.language === 'string' && /^en/i.test(s.language)) ?? subtitles[0]
  const captionsUrl = english && typeof english.downloadLink === 'string' ? english.downloadLink : undefined
  return {
    video: {
      videoUrl,
      postUrl,
      ...(typeof r.text === 'string' && r.text.trim() ? { caption: r.text.trim().slice(0, 2_000) } : {}),
      ...(typeof author === 'string' && author.trim() ? { authorHandle: `@${author.trim().replace(/^@+/, '')}` } : {}),
      ...(typeof meta.duration === 'number' && Number.isFinite(meta.duration) && meta.duration > 0 ? { durationSeconds: meta.duration } : {}),
      ...(typeof r.createTimeISO === 'string' && r.createTimeISO ? { postedAt: r.createTimeISO } : {}),
      ...(captionsUrl ? { captionsUrl } : {}),
    },
  }
}

/**
 * Fetch ONE TikTok post's video location, caption and captions through Apify. Does not download
 * the bytes — {@link acquireSocialVideo} does, behind the host allowlist.
 */
async function tiktokViaMonidOr(postUrl: string, prior: TikTokFetchResult, deadline: StageDeadline = {}): Promise<TikTokFetchResult> {
  if (prior.ok) return prior
  if (prior.code === 'indeterminate' || prior.code === 'unsupported_post') return prior
  const video = await fetchTikTokPostViaMonid(postUrl, deadline)
  return video ? { ok: true, video, runId: 'monid', costUsd: null } : prior
}

export async function fetchTikTokPostVideo(postUrl: string, sink?: CostSink, deadline: StageDeadline = {}): Promise<TikTokFetchResult> {
  if (!isTikTokPostUrl(postUrl)) {
    return { ok: false, code: 'unavailable', reason: 'That is not a link to one TikTok video.' }
  }
  if (!isApifyConfigured()) {
    return tiktokViaMonidOr(postUrl, {
      ok: false,
      code: 'vendor_error',
      reason: socialVendorsConfigured()
        ? 'Video fetching is not configured (APIFY_TOKEN is unset).'
        : SOCIAL_READ_UNCONFIGURED,
    }, deadline)
  }

  const budget = paidRunBudget(TIKTOK_WAIT_MS, TIKTOK_RUN_TIMEOUT_SECS, deadline.deadlineAt, APIFY_SETTLE_RESERVE_MS)
  if (!budget) return { ok: false, code: 'vendor_error', reason: 'There was no time left to look the TikTok up.' }
  let run
  try {
    run = await runActorBounded(
      TIKTOK_ACTOR,
      {
        postURLs: [postUrl],
        resultsPerPage: 1,
        shouldDownloadVideos: true,
        shouldDownloadSubtitles: true,
        shouldDownloadCovers: false,
      },
      { timeoutSecs: budget.timeoutSecs, waitMs: budget.waitMs, maxChargeUsd: TIKTOK_RUN_MAX_CHARGE_USD },
    )
  } catch (error) {
    return tiktokViaMonidOr(postUrl, { ok: false, code: 'vendor_error', reason: error instanceof Error ? error.message : 'TikTok lookup failed' }, deadline)
  }
  // Record the spend BEFORE judging the rows: a run that produced nothing usable still billed.
  await recordApifyCost(sink, run, 'tiktok_post_fetch')

  if (run.indeterminate) {
    if (sink) {
      await reportOpsAlert(sink.service, {
        kind: 'tiktok_fetch_indeterminate',
        dedupeKey: run.runId,
        // Say what already happened to the OPERATOR'S credits. The watch path refunds them on this
        // branch (the operator demonstrably got no analysis), so a reviewer acting on this alert
        // must not issue a second refund. Only the VENDOR side is unknown and needs a human.
        message: `TikTok lookup ended in an unknown state (${run.status}) — Apify may have been charged.`
          + ' The operator\'s credits were already refunded automatically; check the Apify run, not the credit ledger.',
        context: { runId: run.runId, postUrl, status: run.status, workspaceId: sink.workspaceId },
      }).catch(() => undefined)
    }
    return {
      ok: false,
      code: 'indeterminate',
      reason: 'The TikTok lookup did not finish in time and its outcome is unknown — it has been flagged for review.',
      runId: run.runId,
      costUsd: run.costUsd,
    }
  }
  if (run.status !== 'SUCCEEDED' || !run.datasetId) {
    return tiktokViaMonidOr(postUrl, { ok: false, code: 'vendor_error', reason: `TikTok lookup ${run.status.toLowerCase()}.`, runId: run.runId, costUsd: run.costUsd }, deadline)
  }

  const items = await fetchDatasetItems(run.datasetId)
  if (items.length === 0) {
    // The actor answers a private, removed or geo-blocked post with an EMPTY dataset, not an error.
    return tiktokViaMonidOr(postUrl, { ok: false, code: 'unavailable', reason: 'That TikTok could not be read — it may be private, removed, or region-locked.', runId: run.runId, costUsd: run.costUsd }, deadline)
  }
  const parsed = parseTikTokItem(items[0])
  if (parsed && 'slideshow' in parsed) {
    return { ok: false, code: 'unsupported_post', reason: 'That TikTok is a photo slideshow, which the agent cannot watch yet.', runId: run.runId, costUsd: run.costUsd }
  }
  if (!parsed) {
    return tiktokViaMonidOr(postUrl, { ok: false, code: 'unavailable', reason: 'That TikTok has no downloadable video.', runId: run.runId, costUsd: run.costUsd }, deadline)
  }
  return { ok: true, video: parsed.video, runId: run.runId, costUsd: run.costUsd }
}

/** Fetch TikTok's own captions. Best-effort: null on anything but a small `WEBVTT` body. */
export async function fetchTikTokCaptions(captionsUrl: string, deadline: StageDeadline = {}): Promise<string | null> {
  const timeoutMs = stageBudgetMs(15_000, deadline.deadlineAt)
  if (timeoutMs === null) return null
  try {
    const res = await safeFetch(
      captionsUrl,
      { headers: { 'user-agent': BROWSER_UA }, signal: AbortSignal.timeout(timeoutMs) },
      { connectTimeIpCheck: true, maxRedirects: 0 },
    )
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined)
      return null
    }
    const declared = Number(res.headers.get('content-length') ?? 0)
    if (Number.isFinite(declared) && declared > MAX_CAPTIONS_BYTES) {
      await res.body?.cancel().catch(() => undefined)
      return null
    }
    const text = (await res.text()).slice(0, MAX_CAPTIONS_BYTES)
    return /^\s*WEBVTT/.test(text) ? text : null
  } catch {
    return null
  }
}

export interface FacebookVideo {
  /** A direct MP4 on `*.fbcdn.net` — HD when offered, else SD. Signed and short-lived: download now. */
  videoUrl: string
  durationSeconds?: number
  title?: string
}

export type FacebookVideoFetchResult =
  | { ok: true; video: FacebookVideo; runId: string; costUsd: number | null }
  | {
      ok: false
      code: 'unavailable' | 'vendor_error' | 'indeterminate'
      reason: string
      runId?: string
      costUsd?: number | null
    }

/**
 * ENG-773 fix 1 — the actor's MP4 url names the CDN node nearest ITS egress, e.g.
 * `video.fsgn5-6.fna.fbcdn.net`: an ISP-embedded cache (`fna` = Facebook Network Appliance) that
 * resolves to that ISP's address space and is unreachable from a cloud network. Staging's first
 * watch failed at connect ("fetch failed") on exactly this while the same url downloaded from a
 * laptop in 1 s. The signature covers the path and query, not the host, so the generic
 * `video.xx.fbcdn.net` serves the same bytes (measured: HTTP 200, identical content-length).
 */
export function genericFbcdnVideoUrl(url: string): string {
  try {
    const u = new URL(url)
    if (/\.fbcdn\.net$/i.test(u.hostname) && u.hostname.toLowerCase() !== 'video.xx.fbcdn.net') {
      u.hostname = 'video.xx.fbcdn.net'
      return u.toString()
    }
    return url
  } catch {
    return url
  }
}

/** Read the video actor's row (`{ url, result: { medias[], duration, title } }`) into our shape. */
export function parseFacebookVideoItem(row: unknown): FacebookVideo | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  const result = r.result && typeof r.result === 'object' ? (r.result as Record<string, unknown>) : r
  const medias = Array.isArray(result.medias) ? (result.medias as Array<Record<string, unknown>>) : []
  const videos = medias.filter((m) => m && typeof m === 'object' && m.type === 'video' && typeof m.url === 'string' && m.url.startsWith('https://'))
  const pick = videos.find((m) => m.quality === 'HD') ?? videos[0]
  if (!pick) return null
  const durationMs = typeof result.duration === 'number' && Number.isFinite(result.duration) && result.duration > 0 ? result.duration : null
  const title = typeof result.title === 'string' ? result.title.replace(/^[-\s]+/, '').trim() : ''
  return {
    videoUrl: genericFbcdnVideoUrl(pick.url as string),
    ...(durationMs ? { durationSeconds: Math.round(durationMs / 1000) } : {}),
    ...(title && !/^Facebook (Reel|Video)$/i.test(title) ? { title } : {}),
  }
}

/**
 * Fetch ONE Facebook video's MP4 location through the video actor. Does not download the bytes —
 * {@link acquireSocialVideo} does, behind the host allowlist. Mirrors {@link fetchTikTokPostVideo}:
 * spend recorded before judging rows, an unsettled run escalated (never treated as failed).
 */
export async function fetchFacebookVideo(videoUrl: string, sink?: CostSink, deadline: StageDeadline = {}): Promise<FacebookVideoFetchResult> {
  if (!isApifyConfigured()) {
    return {
      ok: false,
      code: 'vendor_error',
      reason: socialVendorsConfigured()
        ? 'Video fetching is not configured (APIFY_TOKEN is unset).'
        : SOCIAL_READ_UNCONFIGURED,
    }
  }
  const budget = paidRunBudget(FACEBOOK_VIDEO_WAIT_MS, FACEBOOK_VIDEO_TIMEOUT_SECS, deadline.deadlineAt, APIFY_SETTLE_RESERVE_MS)
  if (!budget) return { ok: false, code: 'vendor_error', reason: 'There was no time left to look the Facebook video up.' }
  let run
  try {
    run = await runActorBounded(
      FACEBOOK_VIDEO_ACTOR,
      { url: videoUrl },
      {
        timeoutSecs: budget.timeoutSecs,
        waitMs: budget.waitMs,
        maxChargeUsd: FACEBOOK_VIDEO_MAX_CHARGE_USD,
        memoryMbytes: FACEBOOK_VIDEO_MEMORY_MBYTES,
      },
    )
  } catch (error) {
    return { ok: false, code: 'vendor_error', reason: error instanceof Error ? error.message : 'Facebook video lookup failed' }
  }
  await recordApifyCost(sink, run, 'facebook_video_fetch')

  if (run.indeterminate) {
    if (sink) {
      await reportOpsAlert(sink.service, {
        kind: 'facebook_fetch_indeterminate',
        dedupeKey: run.runId,
        message: `Facebook video lookup ended in an unknown state (${run.status}) — Apify may have been charged.`
          + ' The operator\'s credits were already refunded automatically; check the Apify run, not the credit ledger.',
        context: { runId: run.runId, videoUrl, status: run.status, workspaceId: sink.workspaceId },
      }).catch(() => undefined)
    }
    return {
      ok: false,
      code: 'indeterminate',
      reason: 'The Facebook video lookup did not finish in time and its outcome is unknown — it has been flagged for review.',
      runId: run.runId,
      costUsd: run.costUsd,
    }
  }
  if (run.status !== 'SUCCEEDED' || !run.datasetId) {
    return { ok: false, code: 'vendor_error', reason: `Facebook video lookup ${run.status.toLowerCase()}.`, runId: run.runId, costUsd: run.costUsd }
  }
  const items = await fetchDatasetItems(run.datasetId)
  const parsed = parseFacebookVideoItem(items[0])
  if (!parsed) {
    return { ok: false, code: 'unavailable', reason: 'That Facebook video could not be read — it may be private, removed, or not a video.', runId: run.runId, costUsd: run.costUsd }
  }
  return { ok: true, video: parsed, runId: run.runId, costUsd: run.costUsd }
}

/* ────────────────────────── ENG-83: bytes on disk, ready to watch ────────────────────────── */

export type AcquiredSocialVideo =
  | {
      ok: true
      /** YouTube only for a caller that opted in (`allowYouTube`). */
      platform: WatchPlatform
      /** The downloaded file. The caller reads or shrinks it, then removes the directory. */
      path: string
      bytes: number
      sourceUrl: string
      authorHandle?: string
      caption?: string
      durationSeconds?: number
      /** ISO 8601 as the PLATFORM reports it — becomes the cited source's `publishedDate`. */
      postedAt?: string
      /** Platform captions to seed the transcript, when the platform published any. */
      seedTranscript?: string
      /** ENG-1926 — an Instagram clip whose separate sound file could not be joined: it is silent. */
      soundMissing?: boolean
      runId?: string
      costUsd?: number | null
      /** ENG-1382 — what a long X video's moment cost (its speech read), already in the ledger. */
      costRefs?: ReelCostRef[]
    }
  | {
      ok: false
      code: 'unavailable' | 'unsupported_post' | 'too_large' | 'vendor_error' | 'indeterminate'
      reason: string
      /** The paid run behind the failure, when one started — so its cost is counted, not lost. */
      runId?: string
      costUsd?: number | null
      costRefs?: ReelCostRef[]
    }

/**
 * Which URL is allowed to become the CITED source URL for a watched video.
 *
 * `postUrl` is whatever the scraper put in `webVideoUrl` / `url` — an attacker-influenced string
 * from a third-party actor, and the house rule for scraper output is that it is untrusted. It does
 * not stay internal: it becomes the survivor's `finalUrl`, and persistence prefers `finalUrl` over
 * the candidate, so it is what lands in `content_outputs.sources[].url` and what a reader sees in
 * the published footnote. So it has to clear the same gate the operator's own paste cleared, on the
 * same platform. Anything else falls back to the URL we actually asked for, which was validated
 * before a single request went out.
 */
function canonicalPostUrl(reported: string | undefined, requested: string, platform: WatchPlatform): string {
  if (!reported) return requested
  const checked = classifyWatchUrl(reported)
  if (checked.ok && checked.platform === platform) return checked.url
  return requested
}

export interface AcquireSocialVideoOptions {
  /** An existing directory the file is written into. */
  destDir: string
  /** Refused above this many bytes, streaming, before the file is complete. */
  maxBytes: number
  /** Where Apify dollars are recorded. */
  sink?: CostSink
  /** ENG-1929 — stops this read's ffmpeg work (Instagram's sound join) when the watch is cancelled. */
  signal?: AbortSignal
  /**
   * ENG-1272 — download a YouTube video (paid, per second; at most a few minutes long). Only the
   * style-matched clip hunt passes it: every other caller keeps watching YouTube by URL.
   */
  allowYouTube?: boolean
  /** ENG-1272 — the most a YouTube download run may take (the caller's slot outlasts it). */
  youtubeWaitMs?: number
  /** ENG-1282 — a LONG YouTube video: the story whose moment is found in its transcript and downloaded alone. */
  youtubeMomentFor?: string
  /**
   * ENG-1382 — a pasted X video longer than `overSeconds` is cut to its best moment (`story`: what the
   * operator asked, and the post's words); shorter ones are downloaded whole, as before.
   */
  xMoment?: { story: string; overSeconds: number; waitMs?: number }
  /**
   * ENG-1927 — the caller's deadline (epoch ms). Every stage that can start late (a backup scraper,
   * the download, the captions, the sound join) is cut to it, and one with no time left is not
   * started. Absent, every stage keeps its own limit.
   */
  deadlineAt?: number
}

/**
 * Turn a TikTok, Instagram or Facebook post link into a video file on disk, plus what the platform says about
 * it. Every hop is bounded: the actor run by deadline and dollars, the download by host allowlist
 * and a streaming byte cap. The caller decides what to do with the bytes (`decideVideoTransport`).
 */
export async function acquireSocialVideo(target: WatchTarget & { ok: true }, options: AcquireSocialVideoOptions): Promise<AcquiredSocialVideo> {
  const destPath = join(options.destDir, 'source.mp4')
  const deadline: StageDeadline = { deadlineAt: options.deadlineAt }
  // No deadline: the downloader's own 90 s limit, exactly as before. With a deadline and nothing
  // useful left, the download is not started. `timeoutMs: 0` is never passed: the downloader treats
  // a missing timeout as that 90 s default (`timeoutMs ?? DEFAULT`), so a zero would be unsafe if
  // that check ever used `||`, and it would still open the request.
  const downloadClip = async (
    url: string,
    allowHostSuffixes: readonly string[],
    headers?: Record<string, string>,
  ): Promise<{ ok: true; path: string; bytes: number } | { ok: false; reason: string }> => {
    let timeoutMs: number | undefined
    if (options.deadlineAt !== undefined) {
      const budget = stageBudgetMs(VIDEO_DOWNLOAD_CAP_MS, options.deadlineAt)
      if (budget === null) return { ok: false, reason: 'There was no time left to download the video.' }
      timeoutMs = budget
    }
    return downloadBoundedVideo(url, {
      destPath,
      maxBytes: options.maxBytes,
      allowHostSuffixes,
      connectTimeIpCheck: true,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(headers ? { headers } : {}),
    })
  }
  if (target.platform === 'youtube') {
    if (!options.allowYouTube) return { ok: false, code: 'vendor_error', reason: 'YouTube is watched by URL, not downloaded.' }
    const fetched = options.youtubeMomentFor
      ? await (await import('./youtube-moment')).downloadYouTubeMoment(target.url, options.youtubeMomentFor, { destPath, maxBytes: options.maxBytes, sink: options.sink, waitMs: options.youtubeWaitMs })
      : await (await import('./youtube-clips')).downloadYouTubeClip(target.url, { destPath, maxBytes: options.maxBytes, sink: options.sink, waitMs: options.youtubeWaitMs })
    if (!fetched.ok) return { ok: false, code: fetched.code, reason: fetched.reason, ...runOf(fetched) }
    return {
      ok: true,
      platform: 'youtube',
      path: fetched.path,
      bytes: fetched.bytes,
      sourceUrl: target.url,
      ...(fetched.durationSeconds != null ? { durationSeconds: fetched.durationSeconds } : {}),
      runId: fetched.runId,
      costUsd: fetched.costUsd,
    }
  }

  // ENG-1170 — X: free, no vendor run, so no cost to record.
  if (target.platform === 'x') {
    const post = await readXPost(target.url, { maxBytes: options.maxBytes })
    if (!post.ok) return { ok: false, code: post.code, reason: post.reason }
    const seconds = post.video.durationSeconds
    if (options.xMoment && seconds != null && seconds > options.xMoment.overSeconds) {
      const cut = await (await import('./x-moment')).downloadXMoment(post.video, options.xMoment.story, {
        destPath, workDir: options.destDir, maxBytes: options.maxBytes, sink: options.sink, waitMs: options.xMoment.waitMs,
      })
      if (!cut.ok) return { ok: false, code: cut.code, reason: cut.reason, costRefs: cut.costRefs }
      return {
        ok: true,
        platform: 'x',
        path: cut.path,
        bytes: cut.bytes,
        sourceUrl: target.url,
        ...(post.video.authorHandle ? { authorHandle: post.video.authorHandle } : {}),
        ...(post.video.text ? { caption: post.video.text } : {}),
        durationSeconds: cut.durationSeconds,
        ...(post.video.postedAt ? { postedAt: post.video.postedAt } : {}),
        costRefs: cut.costRefs,
      }
    }
    const fetched = await downloadXVideoFile(post.video, { destDir: options.destDir, maxBytes: options.maxBytes })
    if (!fetched.ok) return { ok: false, code: fetched.code, reason: fetched.reason }
    return {
      ok: true,
      platform: 'x',
      path: fetched.path,
      bytes: fetched.bytes,
      sourceUrl: target.url,
      ...(fetched.video.authorHandle ? { authorHandle: fetched.video.authorHandle } : {}),
      ...(fetched.video.text ? { caption: fetched.video.text } : {}),
      ...(fetched.video.durationSeconds != null ? { durationSeconds: fetched.video.durationSeconds } : {}),
      ...(fetched.video.postedAt ? { postedAt: fetched.video.postedAt } : {}),
    }
  }

  if (target.platform === 'tiktok') {
    const postUrl = target.needsResolve ? await resolveTikTokShortLink(target.url) : target.url
    if (!postUrl) {
      return { ok: false, code: 'unavailable', reason: 'That TikTok short link did not lead to a video.' }
    }
    const fetched = await fetchTikTokPostVideo(postUrl, options.sink, deadline)
    if (!fetched.ok) return { ok: false, code: fetched.code, reason: fetched.reason, ...runOf(fetched) }

    const fromApifyStore = hostMatchesSuffixes(fetched.video.videoUrl, APIFY_MEDIA_HOST_SUFFIXES, { httpsOnly: true })
    const token = fromApifyStore ? (process.env.APIFY_TOKEN?.trim()) : undefined
    const download = await downloadClip(
      fetched.video.videoUrl,
      fromApifyStore ? APIFY_MEDIA_HOST_SUFFIXES : TIKTOK_CDN_HOST_SUFFIXES,
      token ? { authorization: `Bearer ${token}` } : undefined,
    )
    if (!download.ok) return { ok: false, code: /limit/i.test(download.reason) ? 'too_large' : 'vendor_error', reason: download.reason, ...runOf(fetched) }

    const seed = fetched.video.captionsUrl ? await fetchTikTokCaptions(fetched.video.captionsUrl, deadline) : null
    return {
      ok: true,
      platform: 'tiktok',
      path: download.path,
      bytes: download.bytes,
      sourceUrl: canonicalPostUrl(fetched.video.postUrl, postUrl, 'tiktok'),
      authorHandle: fetched.video.authorHandle,
      caption: fetched.video.caption,
      durationSeconds: fetched.video.durationSeconds,
      postedAt: fetched.video.postedAt,
      ...(seed ? { seedTranscript: seed } : {}),
      runId: fetched.runId,
      costUsd: fetched.costUsd,
    }
  }

  // ENG-773 — Facebook. A POST url is checked with the cheap posts actor first, so a photo post is
  // refused by name before the video actor's start fee is paid; a reel/video url goes straight to
  // the video actor, and the posts actor is asked afterwards (fail-open) for the caption and page.
  if (target.platform === 'facebook') {
    let post: FacebookPost | null = null
    if (isFacebookPostUrl(target.url)) {
      post = await fetchFacebookPost(target.url, options.sink, deadline)
      if (!post || (!post.text && post.images.length === 0 && !post.hasVideo)) {
        post = await fetchFacebookPostViaMonid(target.url, deadline) ?? post
      }
      if (!post) {
        if (!socialVendorsConfigured()) {
          return { ok: false, code: 'vendor_error', reason: SOCIAL_READ_UNCONFIGURED }
        }
        return { ok: false, code: 'unavailable', reason: 'That Facebook post could not be read — it may be private, removed, or not a public page post.' }
      }
      if (!post.hasVideo) {
        return { ok: false, code: 'unsupported_post', reason: 'That is a Facebook photo or text post, not a video — read it with read_image_url, or pass it to research as a source.' }
      }
    }
    const fetched = await fetchFacebookVideo(target.url, options.sink, deadline)
    if (!fetched.ok) return { ok: false, code: fetched.code, reason: fetched.reason, ...runOf(fetched) }
    const download = await downloadClip(fetched.video.videoUrl, FACEBOOK_MEDIA_HOST_SUFFIXES)
    if (!download.ok) return { ok: false, code: /limit/i.test(download.reason) ? 'too_large' : 'vendor_error', reason: download.reason, ...runOf(fetched) }
    if (!post) post = await fetchFacebookPost(target.url, options.sink, deadline)
    return {
      ok: true,
      platform: 'facebook',
      path: download.path,
      bytes: download.bytes,
      sourceUrl: target.url,
      ...(post?.pageName ? { authorHandle: post.pageName } : {}),
      ...(post?.text ? { caption: post.text } : fetched.video.title ? { caption: fetched.video.title } : {}),
      ...(fetched.video.durationSeconds ? { durationSeconds: fetched.video.durationSeconds } : {}),
      ...(post?.postedAt ? { postedAt: post.postedAt } : {}),
      ...(post?.spokenCaptions ? { seedTranscript: post.spokenCaptions } : {}),
      runId: fetched.runId,
      costUsd: fetched.costUsd,
    }
  }

  // Instagram. ENG-1930 — the reel scraper's rows carry no subtitles, so no hint is passed. `fetchInstagramPostClip` is deliberately ungated: the clearance list is for
  // PUBLISHING footage, and looking at a reel is not using it.
  const fetched = await fetchInstagramPostClip({ postUrl: target.url }, options.sink)
  if (fetched.ok) {
    const download = await downloadClip(fetched.clip.videoUrl, INSTAGRAM_MEDIA_HOST_SUFFIXES)
    if (!download.ok) return { ok: false, code: /limit/i.test(download.reason) ? 'too_large' : 'vendor_error', reason: download.reason, ...runOf(fetched) }
    // ENG-1212 — a post whose sound is a separate file: joined, so the clip is not skipped as silent.
    const withSound = await withSeparateAudio(download.path, fetched.clip.audioUrl, {
      maxBytes: options.maxBytes,
      allowHostSuffixes: INSTAGRAM_MEDIA_HOST_SUFFIXES,
      signal: options.signal,
      deadlineAt: options.deadlineAt,
    })
    return {
      ok: true,
      platform: 'instagram',
      path: download.path,
      bytes: withSound.bytes ?? download.bytes,
      sourceUrl: canonicalPostUrl(fetched.clip.postUrl, target.url, 'instagram'),
      authorHandle: `@${fetched.clip.ownerHandle}`,
      caption: fetched.clip.caption,
      durationSeconds: fetched.clip.durationSeconds,
      postedAt: fetched.clip.postedAt,
      ...(withSound.soundLost ? { soundMissing: true } : {}),
      runId: fetched.runId,
      costUsd: fetched.costUsd,
    }
  }
  if (fetched.indeterminate) return { ok: false, code: 'indeterminate', reason: fetched.reason, ...runOf(fetched) }
  // A clip over the length limit fails the same way every time: never worth a second paid run.
  if (/too long to use/i.test(fetched.reason)) return { ok: false, code: 'unsupported_post', reason: fetched.reason, ...runOf(fetched) }

  const viaMonid = await fetchInstagramVideoViaMonid(target.url, deadline)
  if (viaMonid) {
    const download = await downloadClip(viaMonid.videoUrl, INSTAGRAM_MEDIA_HOST_SUFFIXES)
    if (!download.ok) return { ok: false, code: /limit/i.test(download.reason) ? 'too_large' : 'vendor_error', reason: download.reason, ...runOf(fetched) }
    // ENG-2357 — the same join as the Apify branch, with the DASH manifest's sound file.
    const withSound = await withSeparateAudio(download.path, viaMonid.audioUrl, {
      maxBytes: options.maxBytes,
      allowHostSuffixes: INSTAGRAM_MEDIA_HOST_SUFFIXES,
      signal: options.signal,
      deadlineAt: options.deadlineAt,
    })
    return {
      ok: true,
      platform: 'instagram',
      path: download.path,
      bytes: withSound.bytes ?? download.bytes,
      sourceUrl: canonicalPostUrl(viaMonid.postUrl, target.url, 'instagram'),
      ...(viaMonid.ownerHandle ? { authorHandle: `@${viaMonid.ownerHandle}` } : {}),
      ...(viaMonid.caption ? { caption: viaMonid.caption } : {}),
      ...(withSound.soundLost ? { soundMissing: true } : {}),
      runId: 'monid',
      costUsd: null,
    }
  }

  if (/no downloadable video|photo|private|restricted/i.test(fetched.reason)) return { ok: false, code: 'unavailable', reason: fetched.reason, ...runOf(fetched) }
  return { ok: false, code: 'vendor_error', reason: fetched.reason, ...runOf(fetched) }
}

/** ENG-1032 — the paid run behind a result, when it carries one, so a failure's cost is still counted. */
function runOf(result: object): { runId?: string; costUsd?: number | null } {
  const r = result as { runId?: unknown; costUsd?: unknown }
  return typeof r.runId === 'string'
    ? { runId: r.runId, costUsd: typeof r.costUsd === 'number' ? r.costUsd : null }
    : {}
}

/** Remove a downloaded source file; never throws. */
export async function discardAcquiredVideo(path: string): Promise<void> {
  await unlink(path).catch(() => undefined)
}

export { hostMatchesSuffixes }
