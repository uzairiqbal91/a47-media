/**
 * ENG-1172 (A2) — watch list first, then X, then wider (Andre, 9 Oct; decided, never re-asked):
 *
 *   1. the watch list (ENG-1033's bar: more than 500 likes or 5,000 views, last 24 h);
 *   2. fewer than 3 videos fit the brand → search X and YouTube (ENG-1617, Andre 23 Oct) by the
 *      CLIENT'S TOPICS, last 24 h only;
 *   3. still short → wider: TikTok outside the watch list (Instagram cannot be searched for recent
 *      videos by topic — ENG-1170's vendor test), big credible accounts only.
 *
 * ⚠ This WIDENS the Phase 1 safety rule on purpose. Until now a video could only come from a watch-
 * list account with "repost videos" on. A top-up video comes from an account nobody chose, so:
 *   - it must clear the same viral bar AND a credibility floor (followers, below);
 *   - its owner must be confirmed: a search row names its poster, and a post that SHARES someone
 *     else's video is read as the original post, credited to its creator (ENG-1170);
 *   - an account on the brand's "never repost from" list is never used, and a list that cannot be
 *     read means no top-up at all;
 *   - it is then WATCHED and judged against the brand like every other contender (A1), and a person
 *     approves the finished video before it can post.
 * Every search counts toward the per-client-per-day video cap ($2.50) (`reel_search`).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import { callOpenRouterWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { MINIMAL_REASONING, SMALL_JOB_MODEL } from '@/lib/ai/text-models'
import {
  claimSearch,
  finishSearch,
  insertCandidates,
  type CandidateTier,
  type HuntBrief,
  type NewCandidate,
  type VideoCandidateRow,
  type VideoHuntRow,
} from '@/lib/clip-reel/candidate-store'
import { countsAsOwnFit } from '@/lib/clip-reel/clean-copy'
import { dispatchCandidateVets } from '@/lib/clip-reel/reel-dispatch'
import { UNKNOWN_CALL_ESTIMATE_USD, VIDEO_DAILY_CAP_USD, videoSpendForDay } from '@/lib/clip-reel/video-budget'
import { searchTopicVideos, type FoundVideo, type SearchPlatform } from '@/lib/ingest/video-search'

import { normalizeFootageHandle, readStoredFootageAccounts } from './footage-accounts'
import { dropAlreadyReposted } from './morning-videos'
import { isNeverRepost, loadNeverRepostKeys, neverRepostKey } from './never-repost'
import { TRENDING_MIN_LIKES, TRENDING_MIN_VIEWS } from './types'
import { VIDEO_MAX_SOURCE_SECONDS, VIDEO_MIN_SOURCE_SECONDS } from './video-candidates'

export const TOP_UP_TIERS: ReadonlyArray<{ tier: Exclude<CandidateTier, 'watch_list'>; platforms: SearchPlatform[] }> = [
  // ENG-1617 (Andre, 23 Oct) — YouTube beside X: the cleanest copies of a video are on X and YouTube.
  { tier: 'x', platforms: ['x', 'youtube'] },
  { tier: 'wider', platforms: ['tiktok'] },
]
/**
 * Credible = a real audience. Measured on ENG-1170's live searches (9 Oct): most newest-first X
 * video posts on a city topic come from accounts under 10,000 followers with a few hundred views —
 * noise, not news. TikTok's floor is higher because follower counts there run higher for the same reach.
 * A verified account ranks ahead at equal reach; an UNKNOWN follower count never passes.
 */
export const MIN_FOLLOWERS: Record<Exclude<SearchPlatform, 'youtube'>, number> = { x: 10_000, tiktok: 50_000 }
/**
 * ENG-1617 — YouTube's search names no subscriber count: a YouTube clip shows a real audience by its
 * views instead (twice the trending bar's, as X's follower floor is twice its views bar).
 */
export const YOUTUBE_MIN_VIEWS = 10_000
/** At most this many search phrases per tier (each phrase is one search per platform). */
export const MAX_SEARCH_QUERIES = 3
/** A top-up starts only with this much of the hunt left: a search (~1 min) and its watches (~2–3 min). */
export const TOP_UP_MIN_TIME_LEFT_MS = 5 * 60_000
/**
 * Per search phrase, per platform, at a conservative estimate (measured 9 Oct: X newest + top about
 * $0.016, TikTok about $0.045 for 15 results — its per-result price bounds it far below the actor's
 * $0.50 run ceiling).
 */
const SEARCH_ESTIMATE_USD: Record<SearchPlatform, number> = { x: 0.1, tiktok: 0.1, youtube: 0.05 }
const CONTENDER_ESTIMATE_USD = 2 * UNKNOWN_CALL_ESTIMATE_USD
export const TOP_UP_QUERY_TAG = 'reel.search_queries'
export const TOP_UP_LEDGER_OPERATION = 'reel_search'

/** The next tier this hunt has not searched, or null. */
export function nextTopUpTier(hunt: Pick<VideoHuntRow, 'tiers_done'>): (typeof TOP_UP_TIERS)[number] | null {
  const done = new Set(hunt.tiers_done ?? [])
  return TOP_UP_TIERS.find((t) => !done.has(t.tier)) ?? null
}

/** Credible, viral, the right length, and not on the never-repost list. PURE. */
export function credibleTopUp(video: FoundVideo, neverRepost: ReadonlySet<string>): boolean {
  if (isNeverRepost(neverRepost, video.platform, video.account)) return false
  // ENG-1617 — YouTube's search names no subscriber count: its views show the audience instead.
  if (video.platform === 'youtube') {
    if (video.views == null || video.views < YOUTUBE_MIN_VIEWS) return false
  } else if (video.followers == null || video.followers < MIN_FOLLOWERS[video.platform]) return false
  const viral = (video.likes != null && video.likes > TRENDING_MIN_LIKES) || (video.views != null && video.views > TRENDING_MIN_VIEWS)
  if (!viral) return false
  const d = video.durationSeconds
  return d == null || (d >= VIDEO_MIN_SOURCE_SECONDS && d <= VIDEO_MAX_SOURCE_SECONDS)
}

/** Most watched first; a verified account counts half as much again. PURE. */
export function rankTopUps(videos: readonly FoundVideo[]): FoundVideo[] {
  const score = (v: FoundVideo) => (v.views ?? (v.likes ?? 0) * 20) * (v.verified ? 1.5 : 1)
  return [...videos].sort((a, b) => score(b) - score(a))
}

export interface TopUpDeps {
  search?: typeof searchTopicVideos
  callModel?: typeof callOpenRouterWithFinishReason
  dispatch?: typeof dispatchCandidateVets
}

export type TopUpResult = { kind: 'not_ours' } | { kind: 'searched'; tier: CandidateTier; added: number; note?: string }

/**
 * One tier's search, in the slot that holds the hunt's search lease. Always ends by handing the hunt
 * back to watching with the tier marked searched — even when it found nothing or could not run, so
 * a tier is never paid for twice and the hunt moves on.
 */
export async function topUpHunt(
  service: SupabaseClient,
  planId: string,
  seen: readonly VideoCandidateRow[],
  now: Date,
  deps: TopUpDeps = {},
): Promise<TopUpResult> {
  const hunt = await claimSearch(service, planId, now)
  if (!hunt) return { kind: 'not_ours' }
  const step = nextTopUpTier(hunt)
  if (!step) {
    await finishSearch(service, hunt, 'wider', hunt.brief)
    return { kind: 'searched', tier: 'wider', added: 0 }
  }
  let brief: HuntBrief = hunt.brief
  const done = async (added: number, note?: string): Promise<TopUpResult> => {
    const notes = note ? { ...(brief.topUpNotes ?? {}), [step.tier]: note } : brief.topUpNotes
    const mine = await finishSearch(service, hunt, step.tier, { ...brief, ...(notes ? { topUpNotes: notes } : {}) })
    if (!mine) return { kind: 'not_ours' }
    return { kind: 'searched', tier: step.tier, added, ...(note ? { note } : {}) }
  }

  const topics = (brief.topics ?? []).filter((t) => t.trim()).slice(0, 12)
  if (topics.length === 0) return done(0, 'no topics to search')
  let neverRepost: Set<string>
  try {
    neverRepost = await loadNeverRepostKeys(service, hunt.client_workspace_id)
    // A watch-list account whose "repost videos" switch was turned OFF (ENG-1034 — often after a
    // takedown) is never brought back by a search either.
    for (const key of await repostSwitchedOff(service, hunt.plan_id)) neverRepost.add(key)
  } catch {
    // A takedown list that cannot be read is not an empty one: no account outside the watch list.
    return done(0, 'the never-repost list could not be read')
  }

  // ENG-1141 — the searches are written against the morning run that started the hunt.
  const sink = { service, workspaceId: hunt.client_workspace_id, actorUserId: brief.ownerUserId, runId: brief.runId ?? null }
  const queries = brief.searchQueries ?? await makeSearchQueries(service, hunt, topics, deps.callModel)
  brief = { ...brief, searchQueries: queries }

  // The cap, before the searches, then again for the contenders they would add.
  // ENG-1794 — a repost kept as the fallback is not one of the morning's own: room is searched for.
  const fits = seen.filter(countsAsOwnFit).length
  const spent = (await videoSpendForDay(service, hunt.client_workspace_id, hunt.plan_date, now)).totalUsd
  const searchCost = queries.length * step.platforms.reduce((sum, p) => sum + SEARCH_ESTIMATE_USD[p], 0)
  if (spent + searchCost + CONTENDER_ESTIMATE_USD > VIDEO_DAILY_CAP_USD) return done(0, 'the daily video budget is used up')

  const results = await Promise.all(queries.map((topic) => (deps.search ?? searchTopicVideos)({
    topic,
    platforms: step.platforms,
    sinceHours: 24,
    sink,
    operation: TOP_UP_LEDGER_OPERATION,
    now,
  }).catch(() => ({ videos: [] as FoundVideo[], searches: [] }))))

  const already = new Set(seen.map((c) => c.post_url))
  const unique = new Map<string, FoundVideo>()
  for (const video of results.flatMap((r) => r.videos)) {
    if (!already.has(video.postUrl) && !unique.has(video.postUrl) && credibleTopUp(video, neverRepost)) unique.set(video.postUrl, video)
  }
  // Never the same post twice for this client (30 days), and never one already found unfit. A
  // memory that cannot be read means no top-up (these are accounts nobody chose).
  let fresh: Set<string>
  try {
    fresh = new Set((await dropAlreadyReposted(service, hunt.client_workspace_id, [...unique.values()].map((v) => ({
      id: v.postUrl, postUrl: v.postUrl, account: v.account, platform: v.platform, caption: v.caption, postedAt: v.postedAt,
      views: v.views, likes: v.likes, engagement: null, durationSeconds: v.durationSeconds, alsoPostedBy: [],
    })), now, { strict: true })).map((v) => v.postUrl))
  } catch {
    return done(0, 'past reels could not be read')
  }
  const affordable = Math.floor((VIDEO_DAILY_CAP_USD - spent - searchCost) / CONTENDER_ESTIMATE_USD)
  const need = Math.min(2 * Math.max(0, brief.max - fits), affordable, 6)
  const picked = rankTopUps([...unique.values()].filter((v) => fresh.has(v.postUrl))).slice(0, Math.max(0, need))
  if (picked.length === 0) return done(0, 'no credible video found')

  // The tier is marked searched BEFORE its contenders are written: a slot that dies in between loses
  // this search's finds (paid once), never pays for the search again, and never leaves contenders
  // waiting on a hunt that is still "searching".
  const finished = await done(picked.length)
  if (finished.kind === 'not_ours') return finished
  const rows = await insertCandidates(service, hunt, picked.map((v): NewCandidate => ({
    tier: step.tier,
    platform: v.platform,
    postUrl: v.postUrl,
    account: v.account,
    caption: v.caption,
    postedAt: v.postedAt,
    views: v.views,
    likes: v.likes,
    comments: v.comments,
    followers: v.followers,
    verified: v.verified,
    durationSeconds: v.durationSeconds,
    alsoPostedBy: v.sharedBy ? [v.sharedBy] : [],
  })))
  await (deps.dispatch ?? dispatchCandidateVets)(rows.map((row) => row.id)).catch((error: unknown) => {
    console.error('[video-topup] hand-off failed; the sweep will watch them', { planId, error: (error as Error).message })
  })
  return { kind: 'searched', tier: step.tier, added: rows.length }
}

/** `platform:@handle` of every watch-list account whose "repost videos" switch is off. Throws on a failed read. */
async function repostSwitchedOff(service: SupabaseClient, planId: string): Promise<string[]> {
  const { data: plan, error } = await service.from('daily_plans').select('routine_id').eq('id', planId).maybeSingle()
  if (error || !plan) throw new Error('the plan could not be read')
  const { data: routine, error: routineError } = await service
    .from('editorial_routines')
    .select('cleared_footage_accounts')
    .eq('id', (plan as { routine_id: string }).routine_id)
    .maybeSingle()
  if (routineError || !routine) throw new Error('the routine could not be read')
  return readStoredFootageAccounts((routine as { cleared_footage_accounts: unknown }).cleared_footage_accounts)
    .filter((account) => account.repost_videos === false)
    .map((account) => neverRepostKey(account.platform ?? 'instagram', normalizeFootageHandle(account.handle)))
}

const queriesSchema = z.object({ queries: z.array(z.string().trim().min(2).max(60)).min(1).max(MAX_SEARCH_QUERIES) })

/**
 * The brand's topics as at most three short search phrases (a beat like "Celebrity and entertainment
 * news in the UAE" finds nothing as one long search). One small call, recorded as search spend; if
 * it fails, the first topics, cut to four words, are used.
 */
export async function makeSearchQueries(
  service: SupabaseClient,
  hunt: Pick<VideoHuntRow, 'client_workspace_id' | 'brief'>,
  topics: readonly string[],
  callModel?: typeof callOpenRouterWithFinishReason,
): Promise<string[]> {
  const fallback = topics.slice(0, MAX_SEARCH_QUERIES).map((t) => t.replace(/[#"@,.;:()]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 4).join(' ')).filter(Boolean)
  try {
    const completion = await (callModel ?? callOpenRouterWithFinishReason)(
      [
        `Turn a news brand's topics into at most ${MAX_SEARCH_QUERIES} short search phrases (2 to 4 words each) that find`,
        'videos people are sharing TODAY on X and TikTok. Name the city or country when the topics are local.',
        'No hashtags, no quotes, no operators. Reply with JSON only: {"queries": ["Dubai events", "UAE celebrities"]}',
      ].join('\n'),
      `Audience: ${hunt.brief.brandFit.audience}\nTopics:\n${topics.map((t) => `- ${t}`).join('\n')}`,
      { model: SMALL_JOB_MODEL, reasoning: MINIMAL_REASONING, temperature: 0, maxTokens: 200, responseFormat: { type: 'json_object' }, timeout: 15_000, maxRetries: 1, tag: TOP_UP_QUERY_TAG, workspaceId: hunt.client_workspace_id },
    )
    await recordOpenRouterCost(service, { workspaceId: hunt.client_workspace_id, actorUserId: hunt.brief.ownerUserId, operation: TOP_UP_LEDGER_OPERATION, completion, runId: hunt.brief.runId ?? null })
    const parsed = queriesSchema.safeParse(parseAIResponse(completion.content))
    return parsed.success ? parsed.data.queries : fallback
  } catch {
    return fallback
  }
}
