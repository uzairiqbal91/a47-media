/**
 * ENG-1369 (Andre, 20 Oct) — the trend scan for Instagram and TikTok, which live search cannot read
 * (their posts are video: Grok returned nothing usable on every measured attempt, 3 Sep). Monid's
 * TikHub endpoints search them by keyword instead and return each post's real numbers:
 *
 *   Instagram — `instagram/v2/search_reels`, $0.002 a call. Measured 20 Oct ("bajet 2027"): 12 reels,
 *               the most-watched first, posted up to two weeks back. Popular, not newest: on a quiet
 *               morning nothing may fall inside the window, and the scan says so.
 *   TikTok    — `tiktok/app/v3/fetch_video_search_result`, $0.001 a call. Measured 20 Oct: 10 videos
 *               from the last week (asked), each with its views, likes, comments and shares.
 *
 * The shape of a scan is unchanged (`ScanTrendingResult`), and so is its one rule: a lead is only a
 * lead with real posts behind it. Here that holds BY CONSTRUCTION: the model groups the posts the
 * search returned and names them by their number in the list; the code writes every link and every
 * engagement figure from those posts. The model writes only the topic and its one-line why (links
 * stripped from both: a caption is untrusted text and could ask for one).
 *
 * The window is ENFORCED: a post's own timestamp decides, never the model.
 *
 * Steps (each failure is loud, so a chat scan is refunded and a morning records the error), all
 * inside {@link SOCIAL_SCAN_MAX_MS}:
 *   1. two search keywords from the subject (the beat, on a morning): one small-model call;
 *   2. one Monid search per keyword, side by side; posts outside the window dropped;
 *   3. one small-model call groups what is left into topics.
 */
import { callOpenRouterWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { sanitizeForPrompt, wrapUserContent } from '@/lib/ai/prompt-safety'
import { SMALL_JOB_MODEL } from '@/lib/ai/text-models'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { BEAT_MAX_CHARS } from '@/lib/agent/workspace-beat'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
// Not `monid-run`: it imports the Apify client, which must never reach the chat panel's bundle.
import { monidRows, runMonidJson } from '@/lib/ingest/monid-client'

export type VideoScanPlatform = 'instagram' | 'tiktok'

/**
 * ENG-2138 — who a scan is for. A newsroom wants what is being discussed now. A brand (a workspace
 * made in chat with add_brand) wants reels about its kind of product that get attention: ideas for
 * its own reels, product videos and creator ads included.
 */
export type ScanAudience = 'newsroom' | 'brand'

/** One post a search returned, with the numbers the platform reported for it. */
export interface SocialVideoPost {
  url: string
  account: string
  postedAt: Date
  caption: string
  views: number
  likes: number
  comments: number
}

/** A topic as the scan returns it (`ScanTopic` without its rank). */
export interface SocialVideoTopic {
  topic: string
  why_trending: string
  traction: string
  discussion_links: string[]
}

const SEARCH: Readonly<Record<VideoScanPlatform, { endpoint: string; priceUsd: number; label: string }>> = {
  instagram: { endpoint: '/api/v1/instagram/v2/search_reels', priceUsd: 0.002, label: 'Instagram' },
  tiktok: { endpoint: '/api/v1/tiktok/app/v3/fetch_video_search_result', priceUsd: 0.001, label: 'TikTok' },
}
/** Searches per scan: one per keyword. */
export const SOCIAL_SEARCH_KEYWORDS = 2
/**
 * The whole scan's wall clock (review of ENG-1369): the chat tool's effect lease is 120 s and a
 * morning pack has its own allowance. Past it the scan fails (a chat scan is refunded); what is still
 * running finishes on its own and costs a few tenths of a cent.
 */
export const SOCIAL_SCAN_MAX_MS = 90_000
/**
 * Measured 3–11 s a search on 20 Oct; on 17 Nov two Instagram searches answered in 24 s and 25 s and
 * were dropped by a 25 s wait, so the scan failed (ENG-2138). Keywords (15 s) + search + grouping
 * (15 s) stays inside SOCIAL_SCAN_MAX_MS.
 */
const SEARCH_WAIT_MS = 45_000
const MODEL_CALL_MS = 15_000
/** Posts the grouping call reads: the most-watched in the window. */
const POSTS_READ = 30
const LINKS_PER_TOPIC = 3
const TOPICS_MAX = 8

/**
 * TikTok's `region` for the routine's audience (ISO 3166-1 alpha-2): the Gulf as the UAE (most of our
 * Gulf clients); MENA, South Asia, global or none: TikTok's own default. PURE.
 */
export function tiktokRegion(audience: string | null | undefined): string | null {
  const map: Record<string, string> = { UAE: 'AE', GCC: 'AE', UK: 'GB', US: 'US', AU: 'AU', MY: 'MY', SG: 'SG', IN: 'IN', PK: 'PK', HK: 'HK' }
  return (audience && map[audience]) || null
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : {})

/**
 * When a TikTok video was made, from its id (its top 32 bits are the upload's unix seconds). Staging,
 * 20 Oct: a video uploaded 13 Oct came back with `create_time` 19 Oct 04:00:00 (a round, re-dated time)
 * and passed the 48 h window; the id's time is the true one. PURE.
 */
export function tiktokIdSeconds(id: string): number {
  try {
    return Number(BigInt(id) >> BigInt(32))
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

/** TikHub's TikTok search reply (`search_item_list[].aweme_info`), as posts; dated by the earlier of `create_time` and the id's time. PURE. */
export function parseTikTokSearch(output: unknown): SocialVideoPost[] {
  const root = record(record(output).data ?? output)
  const items = Array.isArray(root.search_item_list) ? root.search_item_list : []
  return items.flatMap((item): SocialVideoPost[] => {
    const aweme = record(record(item).aweme_info)
    const id = text(aweme.aweme_id, 30)
    const author = record(aweme.author)
    const handle = text(author.unique_id, 60)
    const created = num(aweme.create_time)
    if (!/^\d{5,25}$/.test(id) || !/^[\w.]+$/.test(handle) || !created) return []
    const stats = record(aweme.statistics)
    return [{
      url: `https://www.tiktok.com/@${handle}/video/${id}`,
      account: `@${handle}`,
      postedAt: new Date(Math.min(created, tiktokIdSeconds(id)) * 1000),
      caption: text(aweme.desc, 400),
      views: num(stats.play_count),
      likes: num(stats.digg_count),
      comments: num(stats.comment_count),
    }]
  })
}

/** TikHub's Instagram reels search reply (`data.items`), as posts. PURE. */
export function parseInstagramReelSearch(output: unknown): SocialVideoPost[] {
  // `{ data: { count, items } }` (measured 20 Oct); a bare list or `{ items }` reads the same.
  const items = record(record(output).data).items
  const rows = Array.isArray(items) ? items : monidRows(output)
  return rows.flatMap((item): SocialVideoPost[] => {
    const row = record(item)
    const media = record(row.media ?? row)
    const code = text(media.code, 40)
    const user = record(media.user)
    const handle = text(user.username, 60)
    const taken = num(media.taken_at)
    if (!/^[\w-]{5,40}$/.test(code) || !/^[\w.]+$/.test(handle) || !taken) return []
    const caption = record(media.caption)
    return [{
      url: `https://www.instagram.com/reel/${code}/`,
      account: `@${handle}`,
      postedAt: new Date(taken * 1000),
      caption: text(caption.text ?? media.caption, 400),
      views: num(media.play_count) || num(media.ig_play_count) || num(media.view_count),
      likes: num(media.like_count),
      comments: num(media.comment_count),
    }]
  })
}

/** The posts inside the window, once each, the most-watched first. PURE. */
export function postsInWindow(posts: readonly SocialVideoPost[], now: Date, hours: number): SocialVideoPost[] {
  const from = now.getTime() - hours * 3_600_000
  const seen = new Set<string>()
  return posts
    .filter((p) => p.postedAt.getTime() >= from && p.postedAt.getTime() <= now.getTime() + 60_000)
    .filter((p) => !seen.has(p.url) && Boolean(seen.add(p.url)))
    .sort((a, b) => b.views - a.views)
}

const compact = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}k` : String(Math.round(n)))

/** "48 h", or "90 days" for a window of three days or more. PURE. */
export function windowLabel(hours: number): string {
  return hours >= 72 ? `${Math.round(hours / 24)} days` : `${hours} h`
}

/** "3 posts · 61k views · 820 likes in 48 h", from the posts themselves. PURE. */
export function tractionOf(posts: readonly SocialVideoPost[], hours: number): string {
  const sum = (pick: (p: SocialVideoPost) => number) => posts.reduce((total, p) => total + pick(p), 0)
  return `${posts.length} post${posts.length === 1 ? '' : 's'} · ${compact(sum((p) => p.views))} views · ${compact(sum((p) => p.likes))} likes in ${windowLabel(hours)}`
}

export function keywordsSystem(label: string, audience: ScanAudience = 'newsroom'): string {
  if (audience === 'brand') {
    return [
      `You turn a brand's description (what it sells, and to whom) into ${label} search keywords.`,
      `Give ${SOCIAL_SEARCH_KEYWORDS} short keywords (1–3 words each) that people type or tag on ${label} for videos about this KIND OF PRODUCT, in the language its customers use.`,
      'Name the product type itself ("insulated water bottle", "sourdough loaf", "pimple patch"), never the activity or scene around it ("camping gear", "artisan pastry"), and never the brand\'s own name.',
      'Never a year on its own, never a hashtag sign.',
      'Reply with JSON only: {"keywords": ["...", "..."]}',
    ].join('\n')
  }
  return [
    `You turn a newsroom's beat (or an editor's subject) into ${label} search keywords.`,
    `Give ${SOCIAL_SEARCH_KEYWORDS} short keywords (1–3 words each) that people actually type or tag on ${label} about this subject right now, in the language(s) those posts are written in (a Malaysian beat: Malay and English; a Gulf beat: English and Arabic).`,
    'Concrete names beat categories ("Bursa IPO", not "financial markets"). Never a year on its own, never a hashtag sign.',
    'Reply with JSON only: {"keywords": ["...", "..."]}',
  ].join('\n')
}

/** The model's keywords: short, distinct, at most two. PURE. */
export function readKeywords(raw: unknown): string[] {
  const list = record(raw).keywords
  if (!Array.isArray(list)) return []
  const seen = new Set<string>()
  return list
    .map((k) => text(k, 60).replace(/^#/, ''))
    .filter((k) => k.length >= 2 && !seen.has(k.toLowerCase()) && Boolean(seen.add(k.toLowerCase())))
    .slice(0, SOCIAL_SEARCH_KEYWORDS)
}

export function groupingSystem(label: string, hours: number, beat: string | null, audience: ScanAudience = 'newsroom'): string {
  if (audience === 'brand') {
    return [
      `You read ${label} posts a search returned (the last ${windowLabel(hours)}, the most-watched first) and report which kinds of video about this brand's product get attention: ideas for the brand's own reels.`,
      `Group the posts into at most ${TOPICS_MAX} topics. A topic is a concrete video idea or angle ("pouring ice-cold water at a campsite", "before and after a pimple patch"), never a year or a date, never a hashtag.`,
      'Product videos, reviews and creator ads count. Leave out giveaways and posts that are not about this kind of product. A topic with no post behind it does not exist.',
      'Rank the topics by attention (views, likes, comments) and by how close they are to what this brand sells.',
      'Reply with JSON only: {"topics":[{"topic":"...","why_trending":"one sentence on why this kind of video gets attention","posts":[1, 4]}]}',
      '"posts" are the numbers of the posts in the list that show the idea. Never invent a number, and never write a URL.',
      'If nothing in the list is about this kind of product, reply {"topics":[]}.',
      ...(beat ? ['', 'This brand:', wrapUserContent('topics_covered', beat, BEAT_MAX_CHARS)] : []),
    ].join('\n')
  }
  return [
    `You read ${label} posts a search returned (the last ${hours} hours, the most-watched first) and report what is being DISCUSSED: leads for a newsroom, not an article.`,
    `Group the posts into at most ${TOPICS_MAX} topics. A topic is a concrete subject a journalist could research ("minimum wage rise to RM2,000"), never a year or a date, never a hashtag, a headline or a question.`,
    'Leave out posts that are ads, giveaways, or off the subject. A topic with no post behind it does not exist.',
    'Rank the topics by attention (views, likes, comments) and by how useful they are to this publication.',
    'Reply with JSON only: {"topics":[{"topic":"...","why_trending":"one sentence on why it is being discussed now","posts":[1, 4]}]}',
    '"posts" are the numbers of the posts in the list that discuss the topic. Never invent a number, and never write a URL.',
    'If nothing in the list is a usable lead, reply {"topics":[]}.',
    ...(beat ? ['', 'This publication covers:', wrapUserContent('topics_covered', beat, BEAT_MAX_CHARS)] : []),
  ].join('\n')
}

/** The posts as the grouping call reads them, numbered from 1. PURE. */
export function postList(posts: readonly SocialVideoPost[]): string {
  return posts.map((p, i) => `${i + 1}. ${p.account} · ${p.postedAt.toISOString().slice(0, 16)}Z · ${p.views} views · ${p.likes} likes · ${p.comments} comments\n   ${sanitizeForPrompt(p.caption.replace(/\s+/g, ' '), 300)}`).join('\n')
}

const noLinks = (s: string) => s.replace(/(?:https?:\/\/|www\.)\S+/gi, '').replace(/\s{2,}/g, ' ').trim()

/**
 * The model's topics, each with the links and the numbers of the posts it named (by number, written
 * as a number or a numeral string), and how many topics it named that no post was behind. PURE.
 */
export function readGroupedTopics(raw: unknown, posts: readonly SocialVideoPost[], hours: number): { topics: SocialVideoTopic[]; unbacked: number } {
  const list = record(raw).topics
  if (!Array.isArray(list)) return { topics: [], unbacked: 0 }
  const topics: SocialVideoTopic[] = []
  const seen = new Set<string>()
  let unbacked = 0
  for (const entry of list) {
    const e = record(entry)
    const topic = noLinks(text(e.topic, 200))
    if (topic.length < 3 || seen.has(topic.toLowerCase())) continue
    const named = (Array.isArray(e.posts) ? e.posts : []).map((n) => (typeof n === 'string' && /^\d{1,3}$/.test(n.trim()) ? Number(n) : n))
    const behind = [...new Set(named.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= posts.length))].map((n) => posts[n - 1])
    if (!behind.length) { unbacked += 1; continue }
    seen.add(topic.toLowerCase())
    const ranked = [...behind].sort((a, b) => b.views - a.views)
    topics.push({ topic, why_trending: noLinks(text(e.why_trending, 500)), traction: tractionOf(behind, hours), discussion_links: ranked.slice(0, LINKS_PER_TOPIC).map((p) => p.url) })
    if (topics.length >= TOPICS_MAX) break
  }
  return { topics, unbacked: topics.length ? 0 : unbacked }
}

type Call = typeof callOpenRouterWithFinishReason

export interface SocialVideoScanDeps {
  /** Test seam: the scan's wall clock. */
  maxMs?: number
  call?: Call
  search?: (platform: VideoScanPlatform, keyword: string, region: string | null) => Promise<SocialVideoPost[] | null>
  now?: () => Date
}

/** One Monid search: its posts, or null when it did not answer (no key, refused, timed out). Its price is recorded. */
export async function searchSocialVideo(platform: VideoScanPlatform, keyword: string, region: string | null, attribution?: CostAttribution): Promise<SocialVideoPost[] | null> {
  const spec = SEARCH[platform]
  const output = await runMonidJson({
    provider: 'tikhub',
    endpoint: spec.endpoint,
    input: {
      query: platform === 'tiktok'
        // publish_time 7: the last week (its only steps are 1 and 7 days); the window is then held here.
        ? { keyword, publish_time: 7, sort_type: 0, count: 20, ...(region ? { region } : {}) }
        : { keyword },
    },
    waitMs: SEARCH_WAIT_MS,
    label: `${platform} trend search`,
  })
  if (output === null) return null
  // A completed search is billed at the endpoint's list price (Monid's run record carries the same figure).
  recordVendorCost({ provider: 'monid', operation: 'trend_scan_search', costUsd: spec.priceUsd, basis: 'rate_table', units: { endpoint: spec.endpoint }, attribution })
  return platform === 'tiktok' ? parseTikTokSearch(output) : parseInstagramReelSearch(output)
}

/**
 * Scan Instagram or TikTok for `subject` (the operator's words, or the beat). Returns the topics
 * (possibly none: the platform was quiet inside the window) and, when there are none, how many the
 * model named with no post behind them. Throws when it could not search, or ran out of time.
 */
export async function scanSocialVideo(params: Parameters<typeof scanOnce>[0]): Promise<SocialVideoScan> {
  const label = SEARCH[params.platform].label
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} took too long to answer`)), params.deps?.maxMs ?? SOCIAL_SCAN_MAX_MS) })
  try {
    return await Promise.race([scanOnce(params), late])
  } finally {
    clearTimeout(timer)
  }
}

/** The topics, how many the model named with no post behind them, and the keywords searched (ENG-2138). */
export type SocialVideoScan = { topics: SocialVideoTopic[]; unbacked: number; keywords: string[] }

async function scanOnce(params: {
  platform: VideoScanPlatform
  subject: string
  beat: string | null
  hours: number
  audience?: ScanAudience
  region?: string | null
  attribution?: CostAttribution
  deps?: SocialVideoScanDeps
}): Promise<SocialVideoScan> {
  const { platform, hours } = params
  const label = SEARCH[platform].label
  const call = params.deps?.call ?? callOpenRouterWithFinishReason
  const ask = async (system: string, user: string, maxTokens: number): Promise<unknown> => {
    const completion = await call(system, user, {
      model: SMALL_JOB_MODEL, temperature: 0.2, maxTokens, responseFormat: { type: 'json_object' },
      timeout: MODEL_CALL_MS, maxRetries: 1, tag: 'agent.scan-trending.social', ...(params.attribution ? { attribution: params.attribution } : {}),
    })
    if (completion.finishReason === 'length') throw new Error(`the ${label} reply was cut off before it finished`)
    const parsed = parseAIResponse(completion.content)
    if (parsed === null) throw new Error(`the ${label} reply could not be read`)
    return parsed
  }

  const audience = params.audience ?? 'newsroom'
  const keywords = readKeywords(await ask(keywordsSystem(label, audience), `Subject: ${sanitizeForPrompt(params.subject, BEAT_MAX_CHARS)}`, 300))
  if (!keywords.length) throw new Error(`no ${label} search keywords could be made for this subject`)

  const region = platform === 'tiktok' ? tiktokRegion(params.region) : null
  const search = params.deps?.search ?? ((p: VideoScanPlatform, k: string, r: string | null) => searchSocialVideo(p, k, r, params.attribution))
  const results = await Promise.all(keywords.map((k) => search(platform, k, region).catch(() => null)))
  // Nothing answered is not a quiet platform: said as a failure, never as "nothing found".
  if (results.every((r) => r === null)) throw new Error(`${label} did not answer the search`)

  const posts = postsInWindow(results.flatMap((r) => r ?? []), params.deps?.now?.() ?? new Date(), hours).slice(0, POSTS_READ)
  if (!posts.length) {
    // Quiet only when every search answered: half a search that found nothing is not a quiet platform.
    if (results.some((r) => r === null)) {
      throw new Error(`one of the two ${label} searches did not answer in time, and the other found no posts from the last ${windowLabel(hours)}`)
    }
    return { topics: [], unbacked: 0, keywords }
  }
  const grouped = await ask(groupingSystem(label, hours, params.beat, audience), `Keywords searched: ${keywords.join(', ')}\n\nThe posts:\n${postList(posts)}`, 2_000)
  return { ...readGroupedTopics(grouped, posts, hours), keywords }
}
