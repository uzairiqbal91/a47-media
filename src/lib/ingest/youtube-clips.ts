/**
 * ENG-1272 (V8) — YouTube as a clip source for style-matched videos (ENG-1264), and since ENG-1617 for a
 * clean copy of any clip (`findCleanCopy`): a search of
 * recent Shorts and short videos about a story, and a paid download of one (Andre approved the paid
 * downloader on 13 Oct, knowing it breaks YouTube's terms). Nothing else in the app downloads from
 * YouTube: `acquireSocialVideo` takes it only when its caller opts in.
 *
 * Measured 13 Oct:
 *  - search (`streamers/youtube-scraper`): 7 results for $0.0156, with channel, length, date and
 *    whether it is a Short;
 *  - download (`epctex/youtube-video-downloader`): charged per second of the WHOLE video ($0.00045/s
 *    at 720p), with no way to fetch only a part — so only clips up to {@link YOUTUBE_CLIP_MAX_SECONDS}
 *    are offered, and the run's charge is capped at the price of that length.
 *
 * Both runs are bounded (deadline, dollars, memory) and recorded in the cost ledger under their own
 * operation names, so the morning's daily cap never counts them — except the clean-copy hunt's
 * (ENG-1617), which names its own search operation and keeps its downloads on the clip's row.
 */
import type { CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import { recordApifyCost } from '@/lib/clip-reel/fetch-instagram-clip'
import { downloadBoundedVideo } from '@/lib/net/download-bounded-video'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

import { fetchDatasetItems, isApifyConfigured, runActorBounded, type BoundedRunResult } from './apify'

export const YOUTUBE_SEARCH_ACTOR = 'streamers/youtube-scraper'
export const YOUTUBE_DOWNLOAD_ACTOR = 'epctex/youtube-video-downloader'
export const YOUTUBE_SEARCH_OPERATION = 'styled_youtube_search'
export const YOUTUBE_DOWNLOAD_OPERATION = 'styled_youtube_download'
/** The longest video downloaded: the downloader charges for every second of it. */
export const YOUTUBE_CLIP_MAX_SECONDS = 180
/** ENG-1282 — long videos (only their moment downloaded) are offered only when this is switched on. */
export function longVideosEnabled(): boolean {
  return process.env.YOUTUBE_LONG_VIDEOS_ENABLED === 'true'
}

/** ENG-1282 — the longest video a moment is looked for in (only that moment is downloaded). */
export const YOUTUBE_LONG_MAX_SECONDS = 3 * 60 * 60
/** The shortest clip the watch step keeps (REEL_MIN_SOURCE_SECONDS): shorter ones are never paid for. */
export const YOUTUBE_CLIP_MIN_SECONDS = 8
const DOWNLOAD_QUALITY = '720'
const DOWNLOAD_USD_PER_SECOND = 0.00045
const SEARCH_MAX_CHARGE_USD = 0.05
const SEARCH_RESULTS = 6
const RUN_MEMORY_MB = 1024
const APIFY_FILE_HOSTS = ['api.apify.com'] as const

export interface YouTubeClip {
  platform: 'youtube'
  postUrl: string
  /** `@handle` (or the channel name when it has none). */
  account: string
  channelName: string
  caption: string
  postedAt: string | null
  durationSeconds: number | null
  views: number | null
  short: boolean
  /** ENG-1282 — longer than a whole-video download takes: only its moment is downloaded (youtube-moment.ts). */
  long?: boolean
}

/** A YouTube Short's link (youtube.com/shorts/<id>): short by definition, so it can be fetched whole. PURE. */
export function isYouTubeShortUrl(url: string): boolean {
  return /^https?:\/\/(?:www\.|m\.)?youtube\.com\/shorts\/[\w-]{6,}/i.test(url.trim())
}

/**
 * What YouTube's public oEmbed (free, no key) says of a video: the @handle of its channel — what a
 * pasted video is credited to (Andre, 15 Oct), null when it names none — and its title.
 */
export async function youtubeOEmbed(url: string, fetchImpl: typeof fetch = fetch): Promise<{ handle: string | null; title: string } | null> {
  const res = await fetchImpl(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(8_000) })
  if (!res.ok) return null
  const body = await res.json().catch(() => null) as { author_url?: unknown; title?: unknown } | null
  if (!body) return null
  const handle = typeof body.author_url === 'string' ? body.author_url.match(/youtube\.com\/@([\w.-]+)/i)?.[1] : null
  return { handle: handle ? `@${handle}` : null, title: typeof body.title === 'string' ? body.title.trim().slice(0, 300) : '' }
}

/** The @handle of the channel that posted a YouTube video; null when YouTube names none. */
export async function youtubeChannelHandle(url: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  return (await youtubeOEmbed(url, fetchImpl))?.handle ?? null
}

/** "1:02:03" / "01:36" / "58" → seconds; null when unreadable. PURE. */
export function parseYouTubeDuration(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{1,2}(:\d{1,2}){0,2}$/.test(value.trim())) return null
  return value.trim().split(':').reduce((total, part) => total * 60 + Number(part), 0)
}

/** One search row as a clip, or null when it lacks what the hunt needs. PURE. */
export function parseYouTubeSearchItem(raw: unknown): YouTubeClip | null {
  const item = raw as Record<string, unknown> | null
  if (!item || typeof item.url !== 'string' || !/^https:\/\/(www\.)?youtube\.com\/(watch\?v=|shorts\/)/.test(item.url)) return null
  const handle = typeof item.channelUsername === 'string' && item.channelUsername.trim() ? `@${item.channelUsername.trim().replace(/^@/, '')}` : null
  const channelName = typeof item.channelName === 'string' ? item.channelName.trim() : ''
  // A channel with no @handle can be neither credited reliably, ranked nor blocked by the
  // never-repost list (a name is not unique): its clips are not offered.
  if (!handle) return null
  return {
    platform: 'youtube',
    // A "&t=90s" start mark is the uploader's, not the clip's: the watch step finds the moment itself.
    postUrl: item.url.replace(/&t=\d+s?$/, ''),
    account: handle,
    channelName,
    caption: typeof item.title === 'string' ? item.title.slice(0, 300) : '',
    postedAt: typeof item.date === 'string' ? item.date : null,
    durationSeconds: parseYouTubeDuration(item.duration),
    views: typeof item.viewCount === 'number' ? item.viewCount : null,
    short: item.type === 'shorts',
  }
}

/**
 * The search's date filter for a story's window (YouTube offers today / this week / this month).
 * No window (a particular video to find, any date): no filter. PURE.
 */
export function youtubeDateFilter(sinceHours: number | null): 'today' | 'week' | 'month' | undefined {
  if (sinceHours == null) return undefined
  return sinceHours <= 24 ? 'today' : sinceHours <= 24 * 7 ? 'week' : 'month'
}

/**
 * Recent YouTube Shorts and short videos about a topic, newest-relevant first, only those short
 * enough to download. Never throws: a search that could not run finds nothing.
 */
export async function searchYouTubeClips(params: {
  topic: string
  /** Null: any date (Andre, 15 Oct — a particular video to find). */
  sinceHours: number | null
  sink: CostSink
  /** ENG-1617 — the ledger operation the search is written under (a morning copy hunt's counts toward the cap). */
  operation?: string
  now?: Date
  runActor?: typeof runActorBounded
  readDataset?: typeof fetchDatasetItems
}): Promise<YouTubeClip[]> {
  const topic = params.topic.replace(/\s+/g, ' ').trim().slice(0, 120)
  if (!topic || (!isApifyConfigured() && !params.runActor)) return []
  let run: BoundedRunResult
  try {
    run = await (params.runActor ?? runActorBounded)(YOUTUBE_SEARCH_ACTOR, {
      searchQueries: [topic],
      maxResults: SEARCH_RESULTS,
      maxResultsShorts: SEARCH_RESULTS,
      maxResultStreams: 0,
      ...(youtubeDateFilter(params.sinceHours) ? { dateFilter: youtubeDateFilter(params.sinceHours) } : {}),
      sortingOrder: 'relevance',
      downloadSubtitles: false,
    }, { timeoutSecs: 90, waitMs: 80_000, maxChargeUsd: SEARCH_MAX_CHARGE_USD, memoryMbytes: RUN_MEMORY_MB })
  } catch {
    return []
  }
  // Written before the rows are judged: a run that found nothing still billed.
  await recordApifyCost(params.sink, run, params.operation ?? YOUTUBE_SEARCH_OPERATION)
  if (!run.datasetId || !['SUCCEEDED', 'ABORTED', 'TIMED-OUT'].includes(run.status)) return []
  const items = await (params.readDataset ?? fetchDatasetItems)(run.datasetId).catch(() => [] as unknown[])
  const since = params.sinceHours == null ? -Infinity : (params.now ?? new Date()).getTime() - params.sinceHours * 3_600_000
  const seen = new Set<string>()
  const found = items
    .map(parseYouTubeSearchItem)
    .filter((c): c is YouTubeClip => c !== null)
    .filter((c) => c.durationSeconds !== null && c.durationSeconds >= YOUTUBE_CLIP_MIN_SECONDS && c.durationSeconds <= YOUTUBE_LONG_MAX_SECONDS)
    .filter((c) => !c.postedAt || Date.parse(c.postedAt) >= since)
    .filter((c) => !seen.has(c.postUrl) && Boolean(seen.add(c.postUrl)))
    .map((c) => (c.durationSeconds! > YOUTUBE_CLIP_MAX_SECONDS ? { ...c, long: true } : c))
    // Andre, 13 Oct: long videos are paused (the section downloader hands over only 4K, ~18¢ and too
    // slow to shrink in a slot) until we run the downloader ourselves. Off unless switched on.
    .filter((c) => !c.long || longVideosEnabled())
  // ENG-1282 — short videos first (whole, cheaper); a long one (an interview, a keynote) after them.
  return [...found.filter((c) => !c.long), ...found.filter((c) => c.long)]
}

export type YouTubeDownload =
  | { ok: true; path: string; bytes: number; durationSeconds: number | null; runId: string; costUsd: number | null }
  | { ok: false; code: 'vendor_error' | 'too_large' | 'unavailable'; reason: string; runId?: string; costUsd?: number | null }

/**
 * One YouTube video's id from a watch, Shorts, mobile or youtu.be link; null for anything else
 * (a channel, a playlist alone). The downloader is only ever given the clean link for that id, so a
 * `&list=` playlist is never fetched. PURE.
 */
export function youtubeVideoId(url: string): string | null {
  let parsed: URL
  try { parsed = new URL(url) } catch { return null }
  if (parsed.protocol !== 'https:') return null
  const host = parsed.hostname.toLowerCase()
  const id = host === 'youtu.be'
    ? parsed.pathname.slice(1)
    : ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host)
      ? (parsed.pathname === '/watch' ? parsed.searchParams.get('v') : parsed.pathname.match(/^\/shorts\/([^/]+)\/?$/)?.[1]) ?? ''
      : ''
  return /^[\w-]{11}$/.test(id) ? id : null
}

/** The downloader's `output` ("{'url': 'https://…'}", a printed dict) → the file's address. PURE. */
export function downloadedFileUrl(output: unknown): string | null {
  if (output && typeof output === 'object' && typeof (output as { url?: unknown }).url === 'string') return (output as { url: string }).url
  if (typeof output !== 'string') return null
  const match = output.match(/['"]url['"]\s*:\s*['"](https:\/\/[^'"]+)['"]/)
  return match ? match[1] : null
}

/**
 * Download one YouTube video (at most {@link YOUTUBE_CLIP_MAX_SECONDS} long) to `destPath`. The run's
 * charge is capped at what that length costs, so a longer video than the search said cannot bill on.
 */
export async function downloadYouTubeClip(url: string, options: {
  destPath: string
  maxBytes: number
  sink?: CostSink
  /** How long to wait for the run: the caller's slot must outlast it (the run is aborted after). */
  waitMs?: number
  runActor?: typeof runActorBounded
  readDataset?: typeof fetchDatasetItems
}): Promise<YouTubeDownload> {
  const id = youtubeVideoId(url)
  if (!id) return { ok: false, code: 'unavailable', reason: 'That is not a link to one YouTube video.' }
  if (!isApifyConfigured() && !options.runActor) return { ok: false, code: 'vendor_error', reason: 'Video fetching is not configured (APIFY_TOKEN is unset).' }
  let run: BoundedRunResult
  try {
    const waitMs = Math.max(30_000, Math.min(200_000, options.waitMs ?? 200_000))
    run = await (options.runActor ?? runActorBounded)(YOUTUBE_DOWNLOAD_ACTOR, { startUrls: [`https://www.youtube.com/watch?v=${id}`], quality: DOWNLOAD_QUALITY }, {
      timeoutSecs: Math.ceil(waitMs / 1000) + 10,
      waitMs,
      maxChargeUsd: Math.max(0.02, Math.ceil(YOUTUBE_CLIP_MAX_SECONDS * DOWNLOAD_USD_PER_SECOND * 100) / 100),
      memoryMbytes: RUN_MEMORY_MB,
    })
  } catch (error) {
    return { ok: false, code: 'vendor_error', reason: error instanceof Error ? error.message.slice(0, 200) : 'The YouTube download did not start.' }
  }
  await recordApifyCost(options.sink, run, YOUTUBE_DOWNLOAD_OPERATION)
  const spent = { runId: run.runId, costUsd: run.costUsd }
  if (run.indeterminate && options.sink) {
    await reportOpsAlert(options.sink.service, {
      kind: 'youtube_download_indeterminate',
      dedupeKey: run.runId,
      message: `A YouTube download run ended in an unknown state (${run.status}); its cost may be higher than recorded.`,
      context: { runId: run.runId, status: run.status, workspaceId: options.sink.workspaceId },
    }).catch(() => undefined)
  }
  if (run.status !== 'SUCCEEDED' || !run.datasetId) return { ok: false, code: 'vendor_error', reason: `The YouTube download ${run.status.toLowerCase()}.`, ...spent }
  const items = await (options.readDataset ?? fetchDatasetItems)(run.datasetId).catch(() => [] as unknown[])
  const row = items[0] as { status?: unknown; output?: unknown; durationSeconds?: unknown; error?: unknown } | undefined
  const fileUrl = row && row.status === 'succeeded' ? downloadedFileUrl(row.output) : null
  if (!fileUrl) return { ok: false, code: 'unavailable', reason: 'YouTube did not hand over that video.', ...spent }
  const token = process.env.APIFY_TOKEN?.trim()
  const download = await downloadBoundedVideo(fileUrl, {
    destPath: options.destPath,
    maxBytes: options.maxBytes,
    allowHostSuffixes: APIFY_FILE_HOSTS,
    connectTimeIpCheck: true,
    // A clip of a few minutes at 720p is tens of MB: it lands well inside a minute.
    timeoutMs: 60_000,
    ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
  })
  if (!download.ok) return { ok: false, code: /limit/i.test(download.reason) ? 'too_large' : 'vendor_error', reason: download.reason, ...spent }
  const seconds = Number(row?.durationSeconds)
  return { ok: true, path: options.destPath, bytes: download.bytes, durationSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null, ...spent }
}
