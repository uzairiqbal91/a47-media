/**
 * ENG-1170 (A0) — one search for recent VIDEOS about a topic, with their reach, on X and TikTok (and
 * YouTube when asked for, ENG-1617).
 *
 * Until now the app could read named accounts and single links, never search for video by topic.
 * The morning top-up (ENG-1172), the cleanest-copy search (ENG-1173) and chat reels (ENG-1182) all
 * need it.
 *
 * ── Vendors, measured 9 Oct on 5 client topics (numbers on ENG-1170) ──
 *  X       `apidojo/tweet-scraper`, "<topic> filter:videos since:<date>", newest first: ~7.5 s,
 *          ~$0.008, 97–100% videos, views / likes / followers / verified on every row. Its like
 *          filter is ignored, so reach is ranked here. Newest-first can be thin (1 result for "Dubai
 *          weather"), so "Top" is asked alongside it and fills a thin topic.
 *  TikTok  `clockworks/tiktok-scraper` video search with its past-24-hours filter: ~30 s, ~$0.045,
 *          100% videos inside the window, every reach field. No video file unless paid for: the
 *          watch step downloads only the videos it keeps.
 *  Instagram — NOT searched: no vendor tested finds RECENT videos by topic (hashtag search returns a
 *          hashtag's all-time top reels: 3 of 75 from the last day). It stays watch-list only.
 *
 * Every run's cost is written to `workspace_cost_ledger` under the caller's operation, so the $2
 * morning video cap counts it; a run that found nothing still cost money and is still written.
 */
import type { CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import { recordApifyCost } from '@/lib/clip-reel/fetch-instagram-clip'

import { fetchDatasetItems, isApifyConfigured, runActorBounded, type BoundedRunResult } from './apify'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

import { canonicalXStatusUrl, isXStatusUrl, xIdTime, xStatusId } from './x-video'
import { searchYouTubeClips, type YouTubeClip } from './youtube-clips'
import { TIKTOK_ACTOR, TIKTOK_RUN_MAX_CHARGE_USD, isTikTokPostUrl } from './social-post-media'

export const X_SEARCH_ACTOR = 'apidojo/tweet-scraper'
/** `reel_search` counts toward the $2 morning video cap; chat reels are charged to the client instead. */
export type VideoSearchOperation = 'reel_search' | 'chat_reel_search' | 'styled_video_search'
/** ENG-1617 — YouTube's recent short clips too (`searchYouTubeClips`), searched only when a caller names it. */
export type SearchPlatform = 'x' | 'tiktok' | 'youtube'
/** The platforms searched when a caller names none. */
export const SEARCH_PLATFORMS: readonly SearchPlatform[] = ['x', 'tiktok']

const X_MAX_ITEMS = 20
const X_MAX_CHARGE_USD = 0.05
const TIKTOK_RESULTS = 15
/** Both run at once; the slower (TikTok, 19–53 s measured) sets the pace. A slower run keeps what it found. */
const SEARCH_WAIT_MS = 60_000
const SEARCH_TIMEOUT_SECS = 90

export interface FoundVideo {
  platform: SearchPlatform
  postUrl: string
  /** `@handle`. */
  account: string
  caption: string
  postedAt: string | null
  views: number | null
  likes: number | null
  comments: number | null
  followers: number | null
  verified: boolean
  durationSeconds: number | null
  width: number | null
  height: number | null
  /** X: the account whose post shared this video (the result is the ORIGINAL post). */
  sharedBy?: string
}

export interface PlatformSearch {
  platform: SearchPlatform
  ok: boolean
  found: number
  costUsd: number | null
  runIds: string[]
  error?: string
}

export interface SearchTopicVideosParams {
  topic: string
  platforms?: readonly SearchPlatform[]
  /** Only videos posted in the last this-many hours. */
  sinceHours: number
  /** Where the spend is recorded, and under which ledger operation. Required: a search nobody pays for escapes the cap. */
  sink: CostSink
  operation: VideoSearchOperation
  now?: Date
  /** Test seams. */
  runActor?: typeof runActorBounded
  readDataset?: typeof fetchDatasetItems
}

export async function searchTopicVideos(params: SearchTopicVideosParams): Promise<{ videos: FoundVideo[]; searches: PlatformSearch[] }> {
  const platforms = params.platforms ?? SEARCH_PLATFORMS
  const topic = params.topic.replace(/\s+/g, ' ').trim().slice(0, 120)
  if (!topic || platforms.length === 0) return { videos: [], searches: [] }
  if (!isApifyConfigured() && !params.runActor) {
    return { videos: [], searches: platforms.map((platform) => ({ platform, ok: false, found: 0, costUsd: null, runIds: [], error: 'Video search is not configured.' })) }
  }
  const now = params.now ?? new Date()
  const since = new Date(now.getTime() - params.sinceHours * 3_600_000)
  const searches = await Promise.all(platforms.map((platform) => (platform === 'x'
    ? searchX(topic, since, params)
    : platform === 'youtube' ? searchYouTube(topic, since, params) : searchTikTok(topic, since, params))))
  return { videos: searches.flatMap((s) => s.videos), searches: searches.map((s) => s.summary) }
}

/* ───────────────────────────── X ───────────────────────────── */

async function searchX(topic: string, since: Date, params: SearchTopicVideosParams): Promise<{ videos: FoundVideo[]; summary: PlatformSearch }> {
  const day = since.toISOString().slice(0, 10)
  const runs: Array<{ run: BoundedRunResult | null; error?: string }> = []
  const ask = async (sort: 'Latest' | 'Top') => {
    const result = await runSearch(X_SEARCH_ACTOR, { searchTerms: [`${topic} filter:videos since:${day}`], sort, maxItems: X_MAX_ITEMS }, X_MAX_CHARGE_USD, params)
    runs.push(result)
    return result.items.map(parseXItem).filter((v): v is FoundVideo => v !== null && postedSince(v, since))
  }
  // Both at once (measured 9 Oct: one after the other took 82 s with TikTok alongside). Newest
  // first leads; "Top" fills a thin topic.
  const [latest, top] = await Promise.all([ask('Latest'), ask('Top')])
  const videos = dedupe([...latest, ...top])
  return { videos, summary: summarize('x', runs, videos.length) }
}

/** One `apidojo/tweet-scraper` row, or null when it is not a post with a video. PURE. */
export function parseXItem(raw: unknown): FoundVideo | null {
  const row = raw as {
    url?: unknown; fullText?: unknown; text?: unknown; createdAt?: unknown
    viewCount?: unknown; likeCount?: unknown; replyCount?: unknown
    author?: { userName?: unknown; followers?: unknown; isVerified?: unknown; isBlueVerified?: unknown }
    extendedEntities?: { media?: Array<{ type?: unknown; source_status_id_str?: unknown; expanded_url?: unknown; original_info?: { width?: unknown; height?: unknown }; video_info?: { duration_millis?: unknown } }> }
  } | null
  if (!row || typeof row.url !== 'string' || !isXStatusUrl(row.url)) return null
  const video = (row.extendedEntities?.media ?? []).find((m) => m?.type === 'video')
  const handle = typeof row.author?.userName === 'string' ? row.author.userName : null
  if (!video || !handle) return null
  const millis = num(video.video_info?.duration_millis)
  // ── A post that SHARES someone else's video (review of ENG-1170: 9 of 114 sample rows) ──
  // The video is the ORIGINAL post's: its creator is credited and its date decides "recent" (one such
  // clip was from March, reposted yesterday). The reposter's reach still shows the clip is moving.
  const sourceId = typeof video.source_status_id_str === 'string' && /^\d+$/.test(video.source_status_id_str) ? video.source_status_id_str : null
  const original = sourceId && typeof video.expanded_url === 'string' ? canonicalXStatusUrl(video.expanded_url) : null
  // The link and the date must be the same post's.
  if (sourceId && (!original || xStatusId(original) !== sourceId)) return null
  const originalHandle = original ? /^https:\/\/x\.com\/([A-Za-z0-9_]{1,15})\/status\//.exec(original)?.[1] ?? null : null
  if (original && (!originalHandle || originalHandle.toLowerCase() === 'i')) return null
  return {
    platform: 'x',
    postUrl: original ?? canonicalXStatusUrl(row.url) ?? row.url,
    account: `@${originalHandle ?? handle}`,
    caption: typeof row.fullText === 'string' ? row.fullText : typeof row.text === 'string' ? row.text : '',
    postedAt: original ? xIdTime(sourceId!) : isoOf(row.createdAt),
    views: num(row.viewCount),
    likes: num(row.likeCount),
    comments: num(row.replyCount),
    // The reposter's followers and badge say nothing about the creator's: unknown (null / false),
    // and a credibility floor treats unknown followers as not passing.
    followers: original ? null : num(row.author?.followers),
    verified: original ? false : row.author?.isVerified === true || row.author?.isBlueVerified === true,
    ...(original ? { sharedBy: `@${handle}` } : {}),
    durationSeconds: millis != null ? millis / 1000 : null,
    width: num(video.original_info?.width),
    height: num(video.original_info?.height),
  }
}

/* ───────────────────────────── TikTok ───────────────────────────── */

async function searchTikTok(topic: string, since: Date, params: SearchTopicVideosParams): Promise<{ videos: FoundVideo[]; summary: PlatformSearch }> {
  const hours = ((params.now ?? new Date()).getTime() - since.getTime()) / 3_600_000
  const result = await runSearch(TIKTOK_ACTOR, {
    searchQueries: [topic],
    searchSection: '/video',
    videoSearchDateFilter: hours <= 24 ? 'PAST_24_HOURS' : hours <= 24 * 7 ? 'PAST_WEEK' : 'PAST_MONTH',
    resultsPerPage: TIKTOK_RESULTS,
    shouldDownloadVideos: false,
    shouldDownloadCovers: false,
    shouldDownloadSubtitles: false,
  }, TIKTOK_RUN_MAX_CHARGE_USD, params)
  const videos = result.items.map(parseTikTokSearchItem).filter((v): v is FoundVideo => v !== null && postedSince(v, since))
  return { videos, summary: summarize('tiktok', [result], videos.length) }
}

/** One `clockworks/tiktok-scraper` search row, or null for an ad, a slideshow or a broken row. PURE. */
export function parseTikTokSearchItem(raw: unknown): FoundVideo | null {
  const row = raw as {
    webVideoUrl?: unknown; text?: unknown; createTimeISO?: unknown
    playCount?: unknown; diggCount?: unknown; commentCount?: unknown
    isAd?: unknown; isSponsored?: unknown; isSlideshow?: unknown
    authorMeta?: { name?: unknown; fans?: unknown; verified?: unknown }
    videoMeta?: { duration?: unknown; width?: unknown; height?: unknown }
  } | null
  if (!row || typeof row.webVideoUrl !== 'string' || !isTikTokPostUrl(row.webVideoUrl)) return null
  if (row.isAd === true || row.isSponsored === true || row.isSlideshow === true) return null
  const handle = typeof row.authorMeta?.name === 'string' ? row.authorMeta.name : null
  if (!handle) return null
  return {
    platform: 'tiktok',
    postUrl: row.webVideoUrl,
    account: `@${handle}`,
    caption: typeof row.text === 'string' ? row.text : '',
    postedAt: isoOf(row.createTimeISO),
    views: num(row.playCount),
    likes: num(row.diggCount),
    comments: num(row.commentCount),
    followers: num(row.authorMeta?.fans),
    verified: row.authorMeta?.verified === true,
    durationSeconds: num(row.videoMeta?.duration),
    width: num(row.videoMeta?.width),
    height: num(row.videoMeta?.height),
  }
}

/* ───────────────────────────── YouTube ───────────────────────────── */

/**
 * ENG-1617 (Andre, 23 Oct: YouTube as a morning source) — recent Shorts and short videos, as found
 * videos. Only one short enough to download whole (a long one's moment is cut for a styled video only).
 * YouTube's search names no follower count, likes or frame: those are unknown.
 */
async function searchYouTube(topic: string, since: Date, params: SearchTopicVideosParams): Promise<{ videos: FoundVideo[]; summary: PlatformSearch }> {
  const hours = ((params.now ?? new Date()).getTime() - since.getTime()) / 3_600_000
  let clips: YouTubeClip[]
  try {
    clips = await searchYouTubeClips({ topic, sinceHours: hours, sink: params.sink, operation: params.operation, now: params.now, runActor: params.runActor, readDataset: params.readDataset })
  } catch (error) {
    return { videos: [], summary: { platform: 'youtube', ok: false, found: 0, costUsd: null, runIds: [], error: (error as Error).message.slice(0, 200) } }
  }
  const videos = clips
    .filter((c) => !c.long)
    .map((c): FoundVideo => ({
      platform: 'youtube', postUrl: c.postUrl, account: c.account, caption: c.caption, postedAt: c.postedAt,
      views: c.views, likes: null, comments: null, followers: null, verified: false,
      durationSeconds: c.durationSeconds, width: null, height: null,
    }))
    // YouTube often gives only the day (midnight): read as that day's end, or yesterday evening's Short
    // would read as too old (review).
    .filter((v) => postedSince(v.postedAt && Date.parse(v.postedAt) % 86_400_000 === 0 ? { ...v, postedAt: new Date(Date.parse(v.postedAt) + 86_399_000).toISOString() } : v, since))
  // Its run's cost is on the ledger (`searchYouTubeClips` writes it); the run itself is not handed back.
  return { videos, summary: { platform: 'youtube', ok: true, found: videos.length, costUsd: null, runIds: [] } }
}

/* ───────────────────────────── shared ───────────────────────────── */

async function runSearch(
  actor: string,
  input: Record<string, unknown>,
  maxChargeUsd: number,
  params: SearchTopicVideosParams,
): Promise<{ run: BoundedRunResult | null; items: unknown[]; error?: string }> {
  let run: BoundedRunResult
  try {
    run = await (params.runActor ?? runActorBounded)(actor, input, { timeoutSecs: SEARCH_TIMEOUT_SECS, waitMs: SEARCH_WAIT_MS, maxChargeUsd })
  } catch (error) {
    return { run: null, items: [], error: (error as Error).message.slice(0, 200) }
  }
  // Written before the rows are judged: a run that found nothing still billed.
  await recordApifyCost(params.sink, run, params.operation)
  // A run whose end could not be read may still be running and charging: escalated, never assumed.
  if (run.indeterminate && !['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'].includes(run.status)) {
    await reportOpsAlert(params.sink.service, {
      kind: 'video_search_indeterminate',
      dedupeKey: run.runId,
      message: `A video search run (${actor}) ended in an unknown state (${run.status}); its cost may be higher than recorded.`,
      context: { runId: run.runId, actor, status: run.status, workspaceId: params.sink.workspaceId },
    }).catch(() => undefined)
  }
  // A run stopped at the time limit has already written what it found: a partial list is still a list.
  if (!run.datasetId || !(run.status === 'SUCCEEDED' || run.status === 'ABORTED' || run.status === 'TIMED-OUT')) {
    return { run, items: [], error: `search ${run.status.toLowerCase()}` }
  }
  try {
    return { run, items: await (params.readDataset ?? fetchDatasetItems)(run.datasetId) }
  } catch (error) {
    return { run, items: [], error: (error as Error).message.slice(0, 200) }
  }
}

function summarize(platform: SearchPlatform, runs: ReadonlyArray<{ run: BoundedRunResult | null; error?: string }>, found: number): PlatformSearch {
  const costs = runs.map((r) => r.run?.costUsd)
  const error = runs.find((r) => r.error)?.error
  return {
    platform,
    ok: runs.some((r) => r.run?.status === 'SUCCEEDED'),
    found,
    costUsd: costs.some((c) => c == null) ? null : costs.reduce<number>((sum, c) => sum + (c ?? 0), 0),
    runIds: runs.flatMap((r) => (r.run ? [r.run.runId] : [])),
    ...(error ? { error } : {}),
  }
}

function dedupe(videos: readonly FoundVideo[]): FoundVideo[] {
  const seen = new Set<string>()
  // An X post is one post whatever the handle's capitalisation in the link: keyed on its id.
  const key = (v: FoundVideo) => (v.platform === 'x' ? `x:${xStatusId(v.postUrl) ?? v.postUrl}` : v.postUrl)
  return videos.filter((v) => (seen.has(key(v)) ? false : (seen.add(key(v)), true)))
}

function postedSince(video: FoundVideo, since: Date): boolean {
  // A row that does not say when it was posted is not trusted to be recent.
  return video.postedAt != null && new Date(video.postedAt).getTime() >= since.getTime()
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())) return Number(value)
  return null
}

function isoOf(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  const at = new Date(value)
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}
