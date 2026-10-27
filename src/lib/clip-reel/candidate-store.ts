/**
 * ENG-1171 — `editorial_video_hunts` / `editorial_video_candidates`: the morning's videos, watched
 * before they are chosen. See the migration for why each exists. Service-role only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { BrandFitBrief } from './brand-fit'
import type { ReelCostRef } from './reel-watch'

export type HuntStage = 'watching' | 'searching' | 'choosing' | 'done'
export type CandidateTier = 'watch_list' | 'x' | 'wider'
export type CandidateStatus = 'queued' | 'watching' | 'fit' | 'unfit' | 'failed' | 'skipped' | 'chosen' | 'not_chosen'
export const OPEN_CANDIDATE_STATUSES: readonly CandidateStatus[] = ['queued', 'watching']

export interface HuntBrief {
  brandFit: BrandFitBrief
  /** Headlines of the last three days' output, for the not-a-repeat gate. */
  recentOutput: string[]
  /** The routine's slot times; each video posts 45 minutes after one. */
  slotTimes: string[]
  /** The routine owner: who the paid steps are recorded against. */
  ownerUserId: string
  /** ENG-1141 — the morning run (`editorial_routine_runs.id`) the hunt's spend is written against. */
  runId?: string | null
  max: number
  /** ENG-1172 — the brand's topics (its declared beats), for the X and wider top-ups. */
  topics?: string[]
  /** ENG-1172 — the short search phrases made from the topics, once, on the first top-up. */
  searchQueries?: string[]
  /** ENG-1172 — why a tier added nothing ("no credible video found", "the budget is used up"). */
  topUpNotes?: Partial<Record<CandidateTier, string>>
}

export interface HuntOutcome {
  chosen: number
  /** Why each video that was watched was not used, newest morning's wording. */
  passed: Array<{ account: string; post_url: string; reason: string }>
  /** The plain line the card shows when no video was chosen. */
  note: string | null
  /** ENG-1197 — carousel stories offered a photo slideshow (the day's video places left unused). */
  slideshow_offers?: Array<{ item_id: string; headline: string }>
  /** ENG-1198 — carousel stories offered a video carousel: a fit clip of the same story, kept to open it. */
  /** ENG-1373 — or a chosen reel's own clip, as a video carousel of its moments (`slides` set) instead of the reel. */
  video_carousel_offers?: Array<{ item_id: string; candidate_id: string; account: string; post_url: string; slides?: number; credit_account?: string; credit_url?: string }>
}

export interface VideoHuntRow {
  plan_id: string
  client_workspace_id: string
  plan_date: string
  stage: HuntStage
  brief: HuntBrief
  chosen_candidate_ids: string[] | null
  /** ENG-1176 — the other clips cut in after each chosen lead: { leadId: [memberId, ...] }. */
  montage: Record<string, string[]> | null
  /** ENG-1172 — the top-up tiers already searched (never paid for twice). */
  tiers_done: CandidateTier[]
  outcome: HuntOutcome | null
  deadline_at: string
  claimed_at: string | null
  created_at: string
}

export interface VideoCandidateRow {
  id: string
  plan_id: string
  client_workspace_id: string
  plan_date: string
  tier: CandidateTier
  status: CandidateStatus
  /** ENG-1617 — YouTube too (the morning's first search tier). */
  platform: 'instagram' | 'tiktok' | 'x' | 'youtube'
  post_url: string
  account: string
  caption: string | null
  posted_at: string | null
  views: number | null
  likes: number | null
  comments: number | null
  followers: number | null
  verified: boolean | null
  duration_seconds: number | null
  also_posted_by: string[]
  headline: string | null
  bucket: string | null
  pick_reason: string | null
  fit: { fits: boolean; score: number; reason: string; hard_rule: string | null; viral_score: number } | null
  reason: string | null
  analysis: Record<string, unknown> | null
  window_start: number | null
  window_end: number | null
  window_reason: string | null
  trim_checked: boolean | null
  trim_adjustments: string[]
  source_storage_path: string | null
  source_storage_provider: string | null
  source_video_url: string | null
  source_seconds: number | null
  source_width: number | null
  source_height: number | null
  source_caption: string | null
  /** ENG-1503 — a still of the clip from its watch (ai_videos, signed when read); null if never watched. */
  thumbnail_url: string | null
  cost_refs: Array<{ provider: string; external_id: string | null; cost_usd: number | null; recorded: boolean }>
  attempts: number
  claimed_at: string | null
  watched_at: string | null
  created_at: string
}

export const HUNT_COLUMNS = 'plan_id, client_workspace_id, plan_date, stage, brief, chosen_candidate_ids, montage, tiers_done, outcome, deadline_at, claimed_at, created_at'
export const CANDIDATE_COLUMNS = `
  id, plan_id, client_workspace_id, plan_date, tier, status, platform, post_url, account, caption, posted_at,
  views, likes, comments, followers, verified, duration_seconds, also_posted_by, headline, bucket, pick_reason,
  fit, reason, analysis, window_start, window_end, window_reason, trim_checked, trim_adjustments,
  source_storage_path, source_storage_provider, source_video_url, source_seconds, source_width, source_height,
  source_caption, thumbnail_url, cost_refs, attempts, claimed_at, watched_at, created_at
`

export interface NewCandidate {
  tier: CandidateTier
  platform: VideoCandidateRow['platform']
  postUrl: string
  account: string
  caption: string | null
  postedAt: string | null
  views: number | null
  likes: number | null
  comments?: number | null
  followers?: number | null
  verified?: boolean | null
  durationSeconds: number | null
  alsoPostedBy: string[]
  headline?: string | null
  bucket?: string | null
  pickReason?: string | null
}

/** ENG-1503 — the statuses of a clip the hunt finished watching (a queued or watching one is not yet a clip). */
export const WATCHED_CLIP_STATUSES = ['fit', 'unfit', 'chosen', 'not_chosen'] as const

/**
 * ENG-1503 — why a watched clip cannot be swapped into the day's video, or null when it can. A clip the
 * hunt dropped for clutter is never offered; one whose clutter it planned to crop, blur or trim off is
 * offered only while its kept download is there (the reel reuses that file and plan, never a fresh
 * download without them). PURE.
 */
export function clipPickProblem(row: { status: string; source_storage_path: string | null; clean_plan_kind: string | null }): string | null {
  if (!(WATCHED_CLIP_STATUSES as readonly string[]).includes(row.status)) return 'That clip is still being watched. Try again in a minute.'
  if (row.clean_plan_kind === 'drop') return 'That clip has another outlet’s logo or a watermark that cannot be removed, so it cannot be used.'
  if (row.clean_plan_kind && row.clean_plan_kind !== 'clean' && !row.source_storage_path) {
    return 'That clip needs its clutter removed, and its download is no longer kept. Paste its link instead.'
  }
  return null
}

export function candidateCostRows(refs: readonly ReelCostRef[]): VideoCandidateRow['cost_refs'] {
  return refs.map((ref) => ({ provider: ref.provider, external_id: ref.externalId, cost_usd: ref.costUsd, recorded: ref.recorded }))
}

/** One hunt per plan. A second insert for the same plan is a no-op; the existing row is returned. */
export async function insertHunt(
  service: SupabaseClient,
  hunt: { planId: string; workspaceId: string; planDate: string; brief: HuntBrief; deadlineAt: Date },
): Promise<VideoHuntRow> {
  const { error } = await service.from('editorial_video_hunts').upsert({
    plan_id: hunt.planId,
    client_workspace_id: hunt.workspaceId,
    plan_date: hunt.planDate,
    brief: hunt.brief,
    deadline_at: hunt.deadlineAt.toISOString(),
  }, { onConflict: 'plan_id', ignoreDuplicates: true })
  if (error) throw new Error(`editorial_video_hunts insert failed: ${error.message}`)
  const row = await getHunt(service, hunt.planId)
  if (!row) throw new Error('editorial_video_hunts row missing after insert')
  return row
}

/** The plan's candidates; the same post twice in one plan is a no-op (`UNIQUE (plan_id, post_url)`). */
export async function insertCandidates(
  service: SupabaseClient,
  hunt: Pick<VideoHuntRow, 'plan_id' | 'client_workspace_id' | 'plan_date'>,
  candidates: readonly NewCandidate[],
): Promise<VideoCandidateRow[]> {
  if (candidates.length === 0) return []
  const { data, error } = await service
    .from('editorial_video_candidates')
    .upsert(candidates.map((c) => ({
      plan_id: hunt.plan_id,
      client_workspace_id: hunt.client_workspace_id,
      plan_date: hunt.plan_date,
      tier: c.tier,
      platform: c.platform,
      post_url: c.postUrl,
      account: c.account,
      caption: c.caption,
      posted_at: c.postedAt,
      views: c.views,
      likes: c.likes,
      comments: c.comments ?? null,
      followers: c.followers ?? null,
      verified: c.verified ?? null,
      duration_seconds: c.durationSeconds,
      also_posted_by: c.alsoPostedBy.slice(0, 20),
      headline: c.headline ?? null,
      bucket: c.bucket ?? null,
      pick_reason: c.pickReason ?? null,
    })), { onConflict: 'plan_id,post_url', ignoreDuplicates: true })
    .select(CANDIDATE_COLUMNS)
  if (error) throw new Error(`editorial_video_candidates insert failed: ${error.message}`)
  return (data ?? []) as unknown as VideoCandidateRow[]
}

/** Remove a hunt that never started (its candidates go with it). */
export async function deleteHunt(service: SupabaseClient, planId: string): Promise<void> {
  const { error } = await service.from('editorial_video_hunts').delete().eq('plan_id', planId).eq('stage', 'watching')
  if (error) throw new Error(`editorial_video_hunts delete failed: ${error.message}`)
}

/**
 * Record the choice once. A second chooser (a slot that took over a lease while the first was still
 * alive) gets the first one's choice back instead of writing its own.
 */
export async function recordChoice(service: SupabaseClient, planId: string, ids: readonly string[], montage?: Record<string, string[]>): Promise<string[]> {
  const { data, error } = await service
    .from('editorial_video_hunts')
    // ENG-1176 — the montages in the SAME write: a choice is never recorded without its clips.
    .update({ chosen_candidate_ids: ids, ...(montage ? { montage } : {}), updated_at: new Date().toISOString() })
    .eq('plan_id', planId)
    .is('chosen_candidate_ids', null)
    .select('chosen_candidate_ids')
    .maybeSingle()
  if (error) throw new Error(`editorial_video_hunts choice failed: ${error.message}`)
  if (data) return [...ids]
  const hunt = await getHunt(service, planId)
  return hunt?.chosen_candidate_ids ?? []
}

export async function getHunt(service: SupabaseClient, planId: string): Promise<VideoHuntRow | null> {
  const { data, error } = await service.from('editorial_video_hunts').select(HUNT_COLUMNS).eq('plan_id', planId).maybeSingle()
  if (error) throw new Error(`editorial_video_hunts read failed: ${error.message}`)
  return (data as unknown as VideoHuntRow | null) ?? null
}

export async function listCandidates(service: SupabaseClient, planId: string): Promise<VideoCandidateRow[]> {
  const { data, error } = await service
    .from('editorial_video_candidates')
    .select(CANDIDATE_COLUMNS)
    .eq('plan_id', planId)
    .order('created_at', { ascending: true })
  if (error) throw new Error(`editorial_video_candidates read failed: ${error.message}`)
  return (data ?? []) as unknown as VideoCandidateRow[]
}

export async function getCandidate(service: SupabaseClient, id: string): Promise<VideoCandidateRow | null> {
  const { data, error } = await service.from('editorial_video_candidates').select(CANDIDATE_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw new Error(`editorial_video_candidates read failed: ${error.message}`)
  return (data as unknown as VideoCandidateRow | null) ?? null
}

/** Claim a queued candidate for watching. Null when another slot has it, or it is no longer queued. */
export async function claimCandidate(service: SupabaseClient, id: string, now: Date): Promise<VideoCandidateRow | null> {
  const { data: current } = await service.from('editorial_video_candidates').select('attempts').eq('id', id).maybeSingle()
  const attempts = ((current as { attempts?: number } | null)?.attempts ?? 0) + 1
  const { data, error } = await service
    .from('editorial_video_candidates')
    .update({ status: 'watching', claimed_at: now.toISOString(), attempts, updated_at: now.toISOString() })
    .eq('id', id)
    .eq('status', 'queued')
    .select(CANDIDATE_COLUMNS)
    .maybeSingle()
  if (error) throw new Error(`editorial_video_candidates claim failed: ${error.message}`)
  return (data as unknown as VideoCandidateRow | null) ?? null
}

/**
 * Write a candidate. `whileStatus` makes it a compare-and-set: a watch that finishes after the hunt
 * gave up on it (failed for running out of time) does not overwrite that.
 */
export async function updateCandidate(
  service: SupabaseClient,
  id: string,
  patch: Partial<VideoCandidateRow>,
  whileStatus?: CandidateStatus | readonly CandidateStatus[],
): Promise<boolean> {
  let query = service.from('editorial_video_candidates').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
  if (typeof whileStatus === 'string') query = query.eq('status', whileStatus)
  else if (whileStatus) query = query.in('status', [...whileStatus])
  const { data, error } = await query.select('id')
  if (error) throw new Error(`editorial_video_candidates update failed: ${error.message}`)
  return (data ?? []).length > 0
}

export async function updateHunt(service: SupabaseClient, planId: string, patch: Partial<VideoHuntRow>): Promise<void> {
  const { error } = await service.from('editorial_video_hunts').update({ ...patch, updated_at: new Date().toISOString() }).eq('plan_id', planId)
  if (error) throw new Error(`editorial_video_hunts update failed: ${error.message}`)
}

/** A top-up search holds the hunt this long (two searches run at once, ~30–60 s); then the sweep may retake it. */
export const SEARCH_LEASE_MS = 3 * 60_000

/**
 * ENG-1172 — take the hunt for a top-up search: `watching → searching`, or a `searching` whose
 * lease ran out (that slot died; its tier was not marked done, so it is searched again). Null = not ours.
 */
export async function claimSearch(service: SupabaseClient, planId: string, now: Date): Promise<VideoHuntRow | null> {
  const at = now.toISOString()
  const fresh = await service
    .from('editorial_video_hunts')
    .update({ stage: 'searching', claimed_at: at, updated_at: at })
    .eq('plan_id', planId)
    .eq('stage', 'watching')
    .select(HUNT_COLUMNS)
    .maybeSingle()
  if (fresh.error) throw new Error(`editorial_video_hunts search claim failed: ${fresh.error.message}`)
  if (fresh.data) return fresh.data as unknown as VideoHuntRow
  const stale = await service
    .from('editorial_video_hunts')
    .update({ claimed_at: at, updated_at: at })
    .eq('plan_id', planId)
    .eq('stage', 'searching')
    .lt('claimed_at', new Date(now.getTime() - SEARCH_LEASE_MS).toISOString())
    .select(HUNT_COLUMNS)
    .maybeSingle()
  if (stale.error) throw new Error(`editorial_video_hunts search claim failed: ${stale.error.message}`)
  return (stale.data as unknown as VideoHuntRow | null) ?? null
}

/**
 * Hand the hunt back to watching with this tier marked searched (and the search phrases kept).
 * Fenced on THIS slot's lease: a slot whose lease was taken over writes nothing. False = not ours.
 */
export async function finishSearch(service: SupabaseClient, hunt: VideoHuntRow, tier: CandidateTier, brief: HuntBrief): Promise<boolean> {
  const { data, error } = await service
    .from('editorial_video_hunts')
    .update({ stage: 'watching', claimed_at: null, tiers_done: [...new Set([...(hunt.tiers_done ?? []), tier])], brief, updated_at: new Date().toISOString() })
    .eq('plan_id', hunt.plan_id)
    .eq('stage', 'searching')
    .eq('claimed_at', hunt.claimed_at as string)
    .select('plan_id')
  if (error) throw new Error(`editorial_video_hunts search finish failed: ${error.message}`)
  return (data ?? []).length > 0
}

/** A choosing slot holds the hunt this long; after it, the sweep may take the choice over. */
export const CHOOSE_LEASE_MS = 4 * 60_000

/**
 * Take the choice. Exactly one slot wins: the stage moves `watching → choosing`, or a `choosing`
 * whose lease ran out is taken over (that slot died). Null = not ours.
 */
export async function claimChoice(service: SupabaseClient, planId: string, now: Date): Promise<VideoHuntRow | null> {
  const at = now.toISOString()
  const fresh = await service
    .from('editorial_video_hunts')
    .update({ stage: 'choosing', claimed_at: at, updated_at: at })
    .eq('plan_id', planId)
    .eq('stage', 'watching')
    .select(HUNT_COLUMNS)
    .maybeSingle()
  if (fresh.error) throw new Error(`editorial_video_hunts claim failed: ${fresh.error.message}`)
  if (fresh.data) return fresh.data as unknown as VideoHuntRow
  const stale = await service
    .from('editorial_video_hunts')
    .update({ claimed_at: at, updated_at: at })
    .eq('plan_id', planId)
    .eq('stage', 'choosing')
    .lt('claimed_at', new Date(now.getTime() - CHOOSE_LEASE_MS).toISOString())
    .select(HUNT_COLUMNS)
    .maybeSingle()
  if (stale.error) throw new Error(`editorial_video_hunts claim failed: ${stale.error.message}`)
  if (stale.data) return stale.data as unknown as VideoHuntRow
  // ENG-1172 — a top-up search whose slot died past the point a search may start: chosen from what is in.
  const deadSearch = await service
    .from('editorial_video_hunts')
    .update({ stage: 'choosing', claimed_at: at, updated_at: at })
    .eq('plan_id', planId)
    .eq('stage', 'searching')
    .lt('claimed_at', new Date(now.getTime() - SEARCH_LEASE_MS).toISOString())
    .select(HUNT_COLUMNS)
    .maybeSingle()
  if (deadSearch.error) throw new Error(`editorial_video_hunts claim failed: ${deadSearch.error.message}`)
  return (deadSearch.data as unknown as VideoHuntRow | null) ?? null
}
