/**
 * ENG-1623 (ENG-1620 piece 1; Andre, 24 Oct: "build it next") — reverse picture search for a clip's
 * other copies: two stills go to Google Lens (Apify `s-r/google-lens`), and the social posts it finds
 * that show the same picture (X, TikTok, Instagram, YouTube) become copies the clean-copy hunt compares.
 * It finds what neither the caption's credit nor a word search reaches (measured 24 Oct: the clean
 * Sheikh Khaled original on X, Instagram copies of the pink dolphin).
 *
 * The stills are stored privately (`ai_videos`), handed to Lens through a link that expires in 10
 * minutes, and deleted once the run ends. The run is bounded and its cost is on the ledger under the
 * hunt's operation (a morning's counts toward its cap). Never throws: a search that fails finds nothing.
 */
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'

import type { CostSink } from './fetch-instagram-clip'
import { recordApifyCost } from './fetch-instagram-clip'
import { fetchDatasetItems, isApifyConfigured, runActorBounded } from '@/lib/ingest/apify'
import { classifyReelSourceUrl } from '@/lib/ingest/social-post-media'

import { extractClipFrame } from './compose-seventy-thirty'

export const LENS_ACTOR = 's-r/google-lens'
/** Stills searched, as shares of the clip: two moments, so one unlucky frame (a cut, a blur) is not all. */
const STILL_SHARES = [0.3, 0.6] as const
/** $0.005 per image with a match, plus the run's start: two stills stay well under this. */
const LENS_MAX_CHARGE_USD = 0.05
const LENS_WAIT_MS = 90_000
/** Less than this for the whole search (stills, upload, run, unwrapping): it is not started. */
export const LENS_MIN_MS = 100_000
const SIGNED_LINK_SECONDS = 600
/** Matches looked at per still (Lens ranks the closest first), and the posts kept from them all. */
const MATCHES_PER_STILL = 15
export const MAX_LENS_POSTS = 8
const PLATFORM_ORDER: ReadonlyArray<LensPost['platform']> = ['x', 'tiktok', 'youtube', 'instagram']
const UNWRAP_TIMEOUT_MS = 8_000

export interface LensPost {
  platform: 'x' | 'tiktok' | 'instagram' | 'youtube'
  postUrl: string
  /** `@handle` when the link names one (X, TikTok, YouTube @ links); Instagram's never does. */
  account: string
  title: string
}

export interface LensSearchParams {
  service: SupabaseClient
  sink: CostSink & { actorUserId: string }
  operation: string
  videoPath: string
  durationSeconds: number
  workDir: string
  /** The link of the clip itself, never returned as one of its copies. */
  postUrl: string
  /** How long the Lens run may be waited for (ms; the hunt's gathering is bounded). */
  waitMs?: number
  /** Test seams. */
  runActor?: typeof runActorBounded
  readDataset?: typeof fetchDatasetItems
  frame?: typeof extractClipFrame
  unwrap?: (url: string) => Promise<string | null>
  storage?: { upload: (path: string, body: Buffer) => Promise<boolean>; sign: (path: string) => Promise<string | null>; remove: (paths: string[]) => Promise<unknown> }
}

/** The social posts Lens finds showing the same picture as the clip. Never throws. */
export async function lensPosts(params: LensSearchParams): Promise<LensPost[]> {
  if (!isApifyConfigured() && !params.runActor) return []
  if (params.waitMs != null && params.waitMs < LENS_MIN_MS) return []
  const storage = params.storage ?? aiVideosStorage(params.service)
  const paths: string[] = []
  try {
    const links: string[] = []
    for (const share of STILL_SHARES) {
      const png = await (params.frame ?? extractClipFrame)(params.videoPath, `${params.workDir}/lens-${share}.png`, Math.max(0.5, params.durationSeconds * share)).catch(() => null)
      if (!png) continue
      const jpeg = await sharp(png).resize({ width: 720, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer()
      const path = `${params.sink.actorUserId}/lens/${randomUUID()}.jpg`
      if (!(await storage.upload(path, jpeg))) continue
      paths.push(path)
      const signed = await storage.sign(path)
      if (signed) links.push(signed)
    }
    if (links.length === 0) return []
    // Review: waited for only as long as the hunt's gathering allows, so the stills are always deleted
    // and the cost always written inside the slot (a search left running would leave both behind).
    const waitMs = Math.min(LENS_WAIT_MS, (params.waitMs ?? LENS_WAIT_MS + 20_000) - 20_000)
    const run = await (params.runActor ?? runActorBounded)(LENS_ACTOR, { image_urls: links, language: 'en', retries: 2 }, {
      timeoutSecs: Math.ceil(waitMs / 1000) + 10, waitMs, maxChargeUsd: LENS_MAX_CHARGE_USD,
    }).catch(() => null)
    if (!run) return []
    // Written before the rows are judged: a run that found nothing still billed.
    await recordApifyCost(params.sink, run, params.operation)
    if (!run.datasetId || !['SUCCEEDED', 'ABORTED', 'TIMED-OUT'].includes(run.status)) return []
    const items = await (params.readDataset ?? fetchDatasetItems)(run.datasetId).catch(() => [] as unknown[])
    const matches = (items as Array<{ matches?: unknown }>).flatMap((item) => (Array.isArray(item?.matches) ? item.matches.slice(0, MATCHES_PER_STILL) : []))
      .map((m) => m as { url?: unknown; page_url?: unknown; title?: unknown; link_is_redirect?: unknown })
    const unwrap = params.unwrap ?? unwrapGoogleLink
    const resolved = await Promise.all(matches.map(async (m) => {
      const raw = typeof m.page_url === 'string' ? m.page_url : typeof m.url === 'string' ? m.url : null
      if (!raw) return null
      const url = isGoogleRedirect(raw) ? await unwrap(raw).catch(() => null) : raw
      return url ? asLensPost(url, typeof m.title === 'string' ? m.title : '') : null
    }))
    const own = postIdentity(params.postUrl)
    // A post both stills found is likelier the same footage; then X (free to fetch, exact), TikTok and
    // YouTube before Instagram (often a photo post of the scene, which cannot be compared); else Lens's order.
    const keyOf = (p: LensPost) => postIdentity(p.postUrl) ?? p.postUrl
    const posts = resolved.filter((p): p is LensPost => Boolean(p) && keyOf(p as LensPost) !== own)
    const hits = new Map<string, { post: LensPost; count: number; first: number }>()
    posts.forEach((post, i) => {
      const seen = hits.get(keyOf(post))
      if (seen) seen.count += 1
      else hits.set(keyOf(post), { post, count: 1, first: i })
    })
    return [...hits.values()]
      .sort((a, b) => b.count - a.count || PLATFORM_ORDER.indexOf(a.post.platform) - PLATFORM_ORDER.indexOf(b.post.platform) || a.first - b.first)
      .map((h) => h.post)
      .slice(0, MAX_LENS_POSTS)
  } catch {
    return []
  } finally {
    if (paths.length) await storage.remove(paths).catch(() => undefined)
  }
}

/** A post Lens found, as a copy to compare: X, TikTok, Instagram and YouTube video posts only. PURE. */
export function asLensPost(url: string, title: string): LensPost | null {
  const target = classifyReelSourceUrl(url)
  if (!target.ok) return null
  const platform = target.platform
  if (platform !== 'x' && platform !== 'tiktok' && platform !== 'instagram' && platform !== 'youtube') return null
  // A profile, a hashtag or a photo post is not a video post.
  if (platform === 'x' && !/\/status\/\d+/.test(target.url)) return null
  if (platform === 'tiktok' && !/\/video\/\d+/.test(target.url)) return null
  if (platform === 'instagram' && !/\/(?:reel|reels|p|tv)\/[\w-]+/.test(target.url)) return null
  // YouTube: Shorts only — a long video's length is unknown until its paid download (review).
  if (platform === 'youtube' && !/\/shorts\/[\w-]{6,}/.test(target.url)) return null
  const handle = /(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\//i.exec(target.url)?.[1]
    ?? /tiktok\.com\/@([A-Za-z0-9._]+)\//i.exec(target.url)?.[1]
    ?? /instagram\.com\/([A-Za-z0-9._]+)\/(?:reel|p)\//i.exec(target.url)?.[1]
    ?? null
  // Path prefixes that are not accounts: X's "i", Instagram's share prefixes "_t" / "_u".
  const notAHandle = !handle || ['i', '_t', '_u'].includes(handle.toLowerCase())
  return { platform, postUrl: target.url, account: notAHandle ? '' : `@${handle}`, title: title.slice(0, 300) }
}

/** Google's own hosts only (review: "google.com.evil.io" must not pass): www.google.com, google.ae, google.co.uk… */
const GOOGLE_HOST = /^(?:www\.)?google\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/i

/** A Google redirect link (`/goto?…`, `/url?…`) on a Google host. PURE. */
export function isGoogleRedirect(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && GOOGLE_HOST.test(u.hostname) && (u.pathname === '/goto' || u.pathname === '/url')
  } catch {
    return false
  }
}

/**
 * Google's redirect link → the page it points to. A plain `/url?q=` (or `url=`) link names its target
 * in the query (read, never fetched: an unsigned one answers a 200 notice page); a `/goto` link's
 * target is only in its redirect, read with one request that never follows it.
 */
export async function unwrapGoogleLink(url: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (!isGoogleRedirect(url)) return null
  const u = new URL(url)
  if (u.pathname === '/url') {
    const target = u.searchParams.get('q') ?? u.searchParams.get('url')
    return target && /^https:\/\//i.test(target) ? target : null
  }
  const res = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(UNWRAP_TIMEOUT_MS) })
  await res.body?.cancel().catch(() => undefined)
  const location = res.headers.get('location')
  return location && /^https:\/\//i.test(location) ? location : null
}

/** One key per post across link spellings: X and TikTok by id, others by their path. PURE. */
function postIdentity(url: string): string | null {
  const x = /(?:x|twitter)\.com\/[^/]+\/status\/(\d+)/i.exec(url)
  if (x) return `x:${x[1]}`
  const tiktok = /tiktok\.com\/(?:@[^/]+\/)?video\/(\d+)/i.exec(url)
  if (tiktok) return `tiktok:${tiktok[1]}`
  const instagram = /instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([\w-]+)/i.exec(url)
  if (instagram) return `instagram:${instagram[1]}`
  return null
}

function aiVideosStorage(service: SupabaseClient): NonNullable<LensSearchParams['storage']> {
  const bucket = () => service.storage.from('ai_videos')
  return {
    upload: async (path, body) => !(await bucket().upload(path, body, { contentType: 'image/jpeg', upsert: true })).error,
    sign: async (path) => (await bucket().createSignedUrl(path, SIGNED_LINK_SECONDS)).data?.signedUrl ?? null,
    remove: (paths) => bucket().remove(paths),
  }
}
