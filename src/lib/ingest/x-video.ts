/**
 * ENG-1170 — an X (Twitter) post's video, downloaded free from X's public embed endpoint.
 *
 * `cdn.syndication.twimg.com/tweet-result` is what X's own embedded-tweet widget reads: no login,
 * no key. Measured 7 Oct: 16 of 16 X videos came back as mp4 variants up to 1080p with no watermark.
 * It is unofficial and may stop working; a failure here is a plain `vendor_error`, never a guess.
 *
 * Both hops are bounded like every other social download: the JSON by size and time, the video by
 * host allowlist (`video.twimg.com`), a streaming byte cap and no redirects.
 */
import { join } from 'node:path'

import { downloadBoundedVideo } from '@/lib/net/download-bounded-video'
import { safeFetch } from '@/lib/net/safe-fetch'

export const X_HOSTS: ReadonlySet<string> = new Set(['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'])
export const X_VIDEO_HOST_SUFFIXES = ['video.twimg.com'] as const
const SYNDICATION_URL = 'https://cdn.syndication.twimg.com/tweet-result'
const SYNDICATION_TIMEOUT_MS = 15_000
const SYNDICATION_MAX_BYTES = 2 * 1024 * 1024
/** ENG-1924 — `readXPost`'s refusal for a post with no video, so a caller can tell it from a bad link. */
export const X_POST_NO_VIDEO_REASON = 'That X post has no video.'

/** `/<handle>/status/<id>` (also `/i/status/<id>` and `/i/web/status/<id>`). The id, or null. */
export function xStatusId(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (!X_HOSTS.has(parsed.hostname.toLowerCase())) return null
    const match = /^\/(?:[A-Za-z0-9_]{1,15}|i(?:\/web)?)\/status(?:es)?\/(\d{5,25})(?:\/|$)/.exec(parsed.pathname)
    return match ? match[1] : null
  } catch {
    return null
  }
}

export function isXStatusUrl(url: string): boolean {
  return xStatusId(url) !== null
}

/**
 * One spelling per post: `https://x.com/<handle>/status/<id>` (or `/i/status/<id>` when the link
 * names no handle), with no tracking query. What is stored, credited and compared for repeats.
 */
export function canonicalXStatusUrl(url: string): string | null {
  const id = xStatusId(url)
  if (!id) return null
  const handle = /^\/([A-Za-z0-9_]{1,15})\/status/.exec(new URL(url).pathname)?.[1]
  return handle && handle.toLowerCase() !== 'i' ? `https://x.com/${handle}/status/${id}` : `https://x.com/i/status/${id}`
}

/** When an X post was made, read from its id (X ids carry their own timestamp). */
export function xIdTime(id: string): string | null {
  if (!/^\d{5,20}$/.test(id)) return null
  const at = new Date(Math.floor(Number(id) / 4_194_304) + 1_288_834_974_657)
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}

/** The `token` the embed endpoint expects, derived from the id the way X's own widget does. */
export function syndicationToken(id: string): string {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '')
}

export interface XVideo {
  videoUrl: string
  /** Set when this post SHARES another post's video: the original post's id. */
  sharedFromStatusId: string | null
  /** `@handle` of the account that posted it. */
  authorHandle: string | null
  authorFollowers: number | null
  authorVerified: boolean
  text: string
  postedAt: string | null
  durationSeconds: number | null
  width: number | null
  height: number | null
  /** ENG-1382 — the post's HLS playlist: a long video's moment is fetched part by part from it. */
  hlsUrl: string | null
  /** ENG-1382 — the smallest mp4 (a long video's speech is read from it) and its listed bitrate. */
  smallestVideoUrl: string | null
  smallestBitrate: number | null
}

interface Variant { content_type?: string; bitrate?: number; url?: string }

/**
 * The best mp4 that fits the byte cap: X offers up to 25 Mbps, and the top variant of a 3-minute
 * clip can be over 200 MB when a smaller one is fine (review of ENG-1170). PURE.
 */
export function pickVariant(variants: readonly Variant[], durationSeconds: number | null, maxBytes: number): Variant | null {
  const mp4 = variants.filter((v) => v.content_type === 'video/mp4' && typeof v.url === 'string').sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))
  if (mp4.length === 0) return null
  if (durationSeconds == null) return mp4[0]
  // 0.8: the audio track and the container ride on top of the listed video bitrate.
  return mp4.find((v) => ((v.bitrate ?? 0) / 8) * durationSeconds <= maxBytes * 0.8) ?? mp4[mp4.length - 1]
}

/** The best mp4 of the post's first video, and what the post says about itself. PURE. */
export function parseSyndicationVideo(json: unknown, maxBytes = Number.POSITIVE_INFINITY): XVideo | null {
  const row = json as {
    text?: unknown
    created_at?: unknown
    user?: { screen_name?: unknown; followers_count?: unknown; is_blue_verified?: unknown; verified?: unknown }
    mediaDetails?: Array<{ type?: unknown; source_status_id_str?: unknown; original_info?: { width?: unknown; height?: unknown }; video_info?: { duration_millis?: unknown; variants?: Variant[] } }>
  } | null
  const media = (row?.mediaDetails ?? []).find((m) => m?.type === 'video')
  if (!media) return null
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const durationMillis = num(media.video_info?.duration_millis)
  const best = pickVariant(media.video_info?.variants ?? [], durationMillis != null ? durationMillis / 1000 : null, maxBytes)
  if (!best?.url) return null
  const handle = typeof row?.user?.screen_name === 'string' ? `@${row.user.screen_name}` : null
  const variants = media.video_info?.variants ?? []
  const hls = variants.find((v) => /mpegurl/i.test(v.content_type ?? '') && typeof v.url === 'string')
  const smallest = variants.filter((v) => v.content_type === 'video/mp4' && typeof v.url === 'string').sort((a, b) => (a.bitrate ?? 0) - (b.bitrate ?? 0))[0]
  const createdAt = typeof row?.created_at === 'string' ? new Date(row.created_at) : null
  const millis = durationMillis
  return {
    videoUrl: best.url,
    sharedFromStatusId: typeof media.source_status_id_str === 'string' && media.source_status_id_str ? media.source_status_id_str : null,
    authorHandle: handle,
    authorFollowers: num(row?.user?.followers_count),
    authorVerified: row?.user?.is_blue_verified === true || row?.user?.verified === true,
    text: typeof row?.text === 'string' ? row.text : '',
    postedAt: createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt.toISOString() : null,
    durationSeconds: millis != null ? millis / 1000 : null,
    width: num(media.original_info?.width),
    height: num(media.original_info?.height),
    hlsUrl: hls?.url ?? null,
    smallestVideoUrl: smallest?.url ?? null,
    smallestBitrate: num(smallest?.bitrate),
  }
}

export type FetchXVideoResult =
  | { ok: true; path: string; bytes: number; video: XVideo }
  | { ok: false; code: 'unavailable' | 'unsupported_post' | 'too_large' | 'vendor_error'; reason: string }

export type ReadXPostResult =
  | { ok: true; video: XVideo }
  | { ok: false; code: 'unavailable' | 'unsupported_post' | 'vendor_error'; reason: string }

export async function fetchXVideo(postUrl: string, options: { destDir: string; maxBytes: number }): Promise<FetchXVideoResult> {
  const post = await readXPost(postUrl, { maxBytes: options.maxBytes })
  if (!post.ok) return post
  return downloadXVideoFile(post.video, options)
}

/** The post's chosen mp4, whole. */
export async function downloadXVideoFile(video: XVideo, options: { destDir: string; maxBytes: number }): Promise<FetchXVideoResult> {
  const download = await downloadBoundedVideo(video.videoUrl, {
    destPath: join(options.destDir, 'source.mp4'),
    maxBytes: options.maxBytes,
    allowHostSuffixes: X_VIDEO_HOST_SUFFIXES,
    connectTimeIpCheck: true,
  })
  if (!download.ok) return { ok: false, code: /limit/i.test(download.reason) ? 'too_large' : 'vendor_error', reason: download.reason }
  return { ok: true, path: download.path, bytes: download.bytes, video }
}

/**
 * ENG-1382 — what an X post says about its video (length, creator, words, variants), read free from the
 * embed endpoint; nothing is downloaded. A post that shares someone else's video is refused here.
 */
export async function readXPost(postUrl: string, options: { maxBytes?: number } = {}): Promise<ReadXPostResult> {
  const id = xStatusId(postUrl)
  if (!id) return { ok: false, code: 'unsupported_post', reason: 'That is not a link to one X post.' }

  let json: unknown
  try {
    const res = await safeFetch(
      `${SYNDICATION_URL}?id=${id}&lang=en&token=${syndicationToken(id)}`,
      { signal: AbortSignal.timeout(SYNDICATION_TIMEOUT_MS), headers: { accept: 'application/json' } },
      { maxRedirects: 0 },
    )
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined)
      if (res.status === 404) return { ok: false, code: 'unavailable', reason: 'That X post could not be found: it may be private or deleted.' }
      return { ok: false, code: 'vendor_error', reason: `X's embed endpoint answered ${res.status}.` }
    }
    const body = await readCapped(res, SYNDICATION_MAX_BYTES)
    if (body === null) return { ok: false, code: 'vendor_error', reason: 'X answered with more than expected.' }
    json = JSON.parse(body)
  } catch (error) {
    return { ok: false, code: 'vendor_error', reason: `X could not be read: ${(error as Error).message}`.slice(0, 300) }
  }

  const video = parseSyndicationVideo(json, options.maxBytes)
  if (!video) return { ok: false, code: 'unsupported_post', reason: X_POST_NO_VIDEO_REASON }
  // A post that shares someone else's video is not that video's creator: crediting it would be false.
  if (video.sharedFromStatusId) {
    return { ok: false, code: 'unsupported_post', reason: `That X post shares someone else's video. Use the original post: https://x.com/i/status/${video.sharedFromStatusId}` }
  }
  return { ok: true, video }
}

/** The body as text, or null past `maxBytes` (counted as it streams, never read whole first). */
export async function readCapped(res: Response, maxBytes: number): Promise<string | null> {
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined)
    return null
  }
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}
