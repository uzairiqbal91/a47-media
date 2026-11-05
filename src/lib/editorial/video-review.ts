/**
 * ENG-1039 — a person reviews the FINISHED morning video on the card (Andre, 5 Oct).
 *
 * Three acts, each on the persisted rows and never on request fields:
 *  - APPROVE: the only way a video can post. Allowed only for a reel that is `ready`, whose piece is
 *    the one the story points at, with no change waiting. It stamps the item (`video_approved_at/by`)
 *    and approves the piece as that person. A video already held at its slot for want of approval is
 *    released back to the queue.
 *  - WITHDRAW: takes that approval back before the video posts.
 *  - CHANGE: a new headline, a new trim, or a different clip. The approval is taken back at once (the
 *    video they approved is no longer the one that would post), the change waits on the reel row,
 *    and the next making slot applies it. The previous video stays until the new one is ready.
 *
 * Only while the story is still to come: pending, queued or held — never once made or posted.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { clipPickProblem } from '@/lib/clip-reel/candidate-store'
import { getReelForItem, reelEditParts, type EditorialReelRow, type ReelEdit } from '@/lib/clip-reel/reel-store'
import { sanitizeReelHeadline } from '@/lib/clip-reel/render-brand-reel-overlay'
import { contextCanFitUnderHeadline } from '@/lib/clip-reel/render-kit-page'
import { fullFrameKitPage, isTemplateKit, reelPages } from '@/lib/clip-reel/video-kit'
import { layoutPartsProblem, normaliseLayoutParts, sameLayoutParts, storedLayoutParts, type ReelLayoutPart } from '@/lib/clip-reel/reel-layout-parts'
import { resolveVideoKit } from '@/lib/clip-reel/video-kit-store'
import { REEL_CONTEXT_MAX_CHARS, REEL_HEADLINE_MAX_CHARS, REVIEW_TRIM_MAX_SECONDS, REVIEW_TRIM_MIN_SECONDS, handleFromPostUrl, isInstagramOrTikTokUrl } from '@/lib/clip-reel/reel-limits'
import type { DailyPlanItemRow } from '@/types/database'

import { REOPENABLE_TODAY, isAnswerable } from './outlet-trust'
import { recordEvent, transitionItemExecution } from './plan-store'
import { HELD_REASONS } from './types'

export type VideoReviewRefusal =
  | 'not_found'
  | 'not_a_video'
  | 'too_late'
  | 'not_ready'
  | 'change_waiting'
  | 'bad_change'
  | 'not_approved'

export class VideoReviewRefusedError extends Error {
  constructor(public readonly code: VideoReviewRefusal, message: string) {
    super(message)
    this.name = 'VideoReviewRefusedError'
  }
}


const OPEN_STATUSES = new Set(['pending', 'queued', 'held'])

const OPEN_ITEM_STATUSES = ['pending', 'queued', 'held']

interface Loaded {
  item: DailyPlanItemRow
  planId: string
  plan: { id: string; client_workspace_id: string; status: string; plan_date: string; timezone: string | null; routine_id: string }
  reel: EditorialReelRow
}

async function load(service: SupabaseClient, params: { workspaceId: string; itemId: string }, opts: { allowMade?: boolean } = {}): Promise<Loaded> {
  const { data: itemRow, error } = await service.from('daily_plan_items').select('*').eq('id', params.itemId).maybeSingle()
  if (error) throw new Error(`daily_plan_items read failed: ${error.message}`)
  const item = itemRow as DailyPlanItemRow | null
  const { data: planRow, error: planError } = item
    ? await service.from('daily_plans').select('id, client_workspace_id, status, plan_date, timezone, routine_id').eq('id', item.plan_id).maybeSingle()
    : { data: null, error: null }
  if (planError) throw new Error(`daily_plans read failed: ${planError.message}`)
  const plan = planRow as Loaded['plan'] | null
  // The workspace comes from the persisted plan, never the request.
  if (!item || !plan || plan.client_workspace_id !== params.workspaceId) {
    throw new VideoReviewRefusedError('not_found', 'That story is not on this newsroom’s card.')
  }
  if (item.format !== 'clip_reel') throw new VideoReviewRefusedError('not_a_video', 'This story is not a video.')
  // Last Monday's video is never made and posted on Wednesday (the outlet-trust rule, review of ENG-1039).
  if (!isAnswerable(plan, new Date())) {
    throw new VideoReviewRefusedError('too_late', 'This day has passed, so its video can no longer be approved or changed.')
  }
  // ENG-1862 — a made video waiting for its slot may still have its approval taken back.
  const open = OPEN_STATUSES.has(item.execution_status) || (opts.allowMade === true && item.execution_status === 'made')
  if (plan.status === 'cancelled' || !open) {
    throw new VideoReviewRefusedError('too_late', 'This video can no longer be changed: it has already been made, posted or stopped.')
  }
  const reel = await getReelForItem(service, item.id)
  if (!reel) throw new VideoReviewRefusedError('not_ready', 'This video has not been made yet.')
  return { item, planId: plan.id, plan, reel }
}

export async function approveFinishedVideo(
  service: SupabaseClient,
  params: { workspaceId: string; itemId: string; actorUserId: string; now: Date },
): Promise<{ released: boolean }> {
  const { item, planId, plan, reel } = await load(service, params)
  if (reel.status !== 'ready' || !reel.content_output_id || reel.content_output_id !== item.content_output_id) {
    throw new VideoReviewRefusedError('not_ready', 'The finished video is not ready to approve yet.')
  }
  if (reel.edit) throw new VideoReviewRefusedError('change_waiting', 'Your change is still being made. Approve the new video when it is ready.')
  // The piece must carry the very video the card plays: a half-written change could otherwise get a
  // video nobody watched approved.
  const { data: piece } = await service.from('content_outputs').select('video_url').eq('id', reel.content_output_id).maybeSingle()
  if ((piece as { video_url?: string | null } | null)?.video_url !== reel.video_url) {
    // Only a change that stopped half-way leaves these apart (a change in progress is caught above).
    throw new VideoReviewRefusedError('not_ready', 'The last change did not finish. Make the change again before approving.')
  }

  const at = params.now.toISOString()
  const { data: stamped, error: itemError } = await service
    .from('daily_plan_items')
    // ENG-1862 — a person's yes ends a take-back of this video.
    .update({ video_approved_at: at, video_approved_by: params.actorUserId, approval_taken_back_at: null, approval_taken_back_by: null })
    .eq('id', item.id)
    .is('video_approved_at', null)
    .in('execution_status', OPEN_ITEM_STATUSES)
    .select('id')
    .maybeSingle()
  if (itemError) throw new Error(`video approval write failed: ${itemError.message}`)
  // Already approved — a double tap, or an approval whose piece write or release never finished
  // (a crash, or a paused routine that has since resumed). Finish that job; stamp and record nothing new.
  let approver = params.actorUserId
  let current: Pick<DailyPlanItemRow, 'execution_status' | 'held_reason'> = item
  if (!stamped) {
    const { data: again } = await service
      .from('daily_plan_items')
      .select('video_approved_at, video_approved_by, execution_status, held_reason')
      .eq('id', item.id)
      .maybeSingle()
    const row = again as (Pick<DailyPlanItemRow, 'execution_status' | 'held_reason'> & { video_approved_at: string | null; video_approved_by: string | null }) | null
    if (!row?.video_approved_at) return { released: false }
    approver = row.video_approved_by ?? params.actorUserId
    current = row
  }
  const { error: outputError } = await service
    .from('content_outputs')
    .update({ review_status: 'approved', reviewed_by: approver, reviewed_at: at })
    .eq('id', reel.content_output_id)
    .eq('client_workspace_id', params.workspaceId)
    .neq('review_status', 'approved')
  if (outputError) throw new Error(`video piece approval failed: ${outputError.message}`)

  // A change requested while this approval was being written: it approved a video that is about to
  // be replaced, so it is taken back (review of ENG-1039).
  const after = await getReelForItem(service, item.id)
  if (!after || after.status !== 'ready' || after.edit || after.version !== reel.version || after.video_url !== reel.video_url) {
    await clearApproval(service, { item: { ...item, video_approved_at: at }, planId, plan, reel }, params.workspaceId)
    throw new VideoReviewRefusedError('change_waiting', 'The video changed while you approved it. Approve the new video when it is ready.')
  }

  // A video already held at its slot for want of approval goes back on the queue — only on a day that
  // is still running and a routine that is not paused (the outlet-trust rules).
  let released = false
  if (current.execution_status === 'held' && current.held_reason === HELD_REASONS.videoNotWatched) {
    const { data: routine } = await service.from('editorial_routines').select('status').eq('id', plan.routine_id).maybeSingle()
    if ((routine as { status?: string } | null)?.status === 'active') {
      released = Boolean(await transitionItemExecution(service, { itemId: item.id, from: ['held'], to: 'queued', patch: { held_reason: null } }))
      if (released && REOPENABLE_TODAY.has(plan.status)) {
        await service.from('daily_plans').update({ status: 'executing' }).eq('id', plan.id).in('status', [...REOPENABLE_TODAY])
      }
    }
  }
  if (!stamped) return { released }
  await recordEvent(service, {
    planId,
    itemId: item.id,
    workspaceId: params.workspaceId,
    eventType: 'video_approved',
    actorKind: 'human',
    actorUserId: params.actorUserId,
    payload: { content_output_id: reel.content_output_id, version: reel.version, released, headline: item.headline },
  })
  return { released }
}

/** Take back an approval (the video stays; it just will not post). Also used before any change. */
async function clearApproval(service: SupabaseClient, loaded: Loaded, workspaceId: string, opts: { requireRow?: boolean } = {}): Promise<boolean> {
  if (!loaded.item.video_approved_at) return false
  const { data: cleared, error } = await service
    .from('daily_plan_items')
    .update({ video_approved_at: null, video_approved_by: null })
    .eq('id', loaded.item.id)
    .in('execution_status', OPEN_ITEM_STATUSES)
    .select('id')
    .maybeSingle()
  if (error) throw new Error(`video approval withdrawal failed: ${error.message}`)
  // ENG-1862 review — the story moved on (made, or claimed for posting) since it was read: the piece
  // is left approved and the person told, never "taken back" over a post that is going out.
  if (!cleared && opts.requireRow) throw new VideoReviewRefusedError('too_late', 'This video moved on while you answered. Reload the card to see where it stands.')
  if (loaded.reel.content_output_id) {
    const { error: outputError } = await service
      .from('content_outputs')
      .update({ review_status: 'pending_review', reviewed_by: null, reviewed_at: null })
      .eq('id', loaded.reel.content_output_id)
      .eq('client_workspace_id', workspaceId)
      .eq('review_status', 'approved')
    if (outputError) throw new Error(`video piece withdrawal failed: ${outputError.message}`)
  }
  return true
}

export async function withdrawVideoApproval(
  service: SupabaseClient,
  params: { workspaceId: string; itemId: string; actorUserId: string },
): Promise<void> {
  const loaded = await load(service, params, { allowMade: true })
  // ENG-1862 — made and waiting for its slot: held for a person first, over `made` only, so a take-back
  // that loses the race with the publish claim says so rather than claiming a post was stopped.
  if (loaded.item.execution_status === 'made') {
    if (!loaded.item.video_approved_at) throw new VideoReviewRefusedError('not_approved', 'This video was not approved.')
    const held = await transitionItemExecution(service, {
      itemId: loaded.item.id,
      from: ['made'],
      to: 'held',
      patch: { held_reason: HELD_REASONS.videoNotWatched },
    })
    if (!held) throw new VideoReviewRefusedError('too_late', 'This video is already going out, so its approval can no longer be taken back.')
    loaded.item = held
  }
  if (!(await clearApproval(service, loaded, params.workspaceId, { requireRow: true }))) {
    throw new VideoReviewRefusedError('not_approved', 'This video was not approved.')
  }
  await recordEvent(service, {
    planId: loaded.planId,
    itemId: loaded.item.id,
    workspaceId: params.workspaceId,
    eventType: 'video_approval_withdrawn',
    actorKind: 'human',
    actorUserId: params.actorUserId,
    payload: { content_output_id: loaded.reel.content_output_id },
  })
}

export type VideoChange =
  | { kind: 'headline'; headline: string }
  /** ENG-1625 — the line of context under the headline; empty takes it off. */
  | { kind: 'context'; context: string }
  | { kind: 'trim'; start: number; end: number }
  | { kind: 'swap'; url: string; storagePath?: string; account?: string }
  /**
   * ENG-1503 — one of the clips the morning hunt watched for THIS day: the server reads its link and
   * credit off the candidate row, never from the request.
   */
  | { kind: 'clip'; candidateId: string }
  /** ENG-1175 — the route has checked the style is the brand's own (built-in, or learned and confirmed). */
  | { kind: 'style'; ref: string }
  /**
   * ENG-1846 — any of headline, line, trim and style at once, made in one re-render. Only the parts the
   * reviewer changed are sent; the route has checked a style is the brand's own.
   */
  | { kind: 'changes'; headline?: string; context?: string; trim?: { start: number; end: number }; style?: string; layout?: ReelLayoutPart[] }
  /** ENG-1858 — parts of the video in another of its reel template's layouts (the whole list; empty = none). */
  | { kind: 'layout'; parts: ReelLayoutPart[] }

type SingleChange = Exclude<VideoChange, { kind: 'clip' } | { kind: 'changes' }>
type ChangesChange = Extract<VideoChange, { kind: 'changes' }>

/** ENG-1846 — the parts of a several-at-once change, each as its own change, in the order the card shows them. */
export function changeParts(change: ChangesChange): SingleChange[] {
  return [
    ...(change.headline !== undefined ? [{ kind: 'headline' as const, headline: change.headline }] : []),
    ...(change.context !== undefined ? [{ kind: 'context' as const, context: change.context }] : []),
    ...(change.trim ? [{ kind: 'trim' as const, start: change.trim.start, end: change.trim.end }] : []),
    ...(change.style !== undefined ? [{ kind: 'style' as const, ref: change.style }] : []),
    ...(change.layout ? [{ kind: 'layout' as const, parts: change.layout }] : []),
  ]
}

type ProblemReel = Pick<EditorialReelRow, 'source_seconds' | 'headline' | 'window_start' | 'window_end'> & Partial<Pick<EditorialReelRow, 'style_id' | 'template' | 'source_video_url' | 'kit_ref' | 'context_line' | 'headline_note' | 'layout_parts'>>

/**
 * ENG-1846 — every part checked, the line against the headline it will sit under (the NEW one when the
 * headline changes too). Null when all of it is fine.
 */
export function videoChangesProblem(change: ChangesChange, reel: ProblemReel): string | null {
  const parts = changeParts(change)
  if (parts.length === 0) return 'Change something first.'
  const newHeadline = change.headline !== undefined ? change.headline.trim() : null
  for (const part of parts) {
    // ENG-1858 — the parts are checked against the video's length after its new trim.
    const against = part.kind === 'context' && newHeadline
      ? { ...reel, headline: newHeadline, headline_note: null }
      : part.kind === 'layout'
        ? {
          ...reel,
          ...(change.trim ? { window_start: change.trim.start, window_end: change.trim.end } : {}),
          // With a style change too, the new style is checked as a template in `requestVideoChange`.
          ...(change.style !== undefined ? { kit_ref: change.style, layout_parts: null } : {}),
        }
        : reel
    const problem = videoChangeProblem(part, against)
    if (problem) return problem
  }
  return null
}

/** The change, checked against the kept facts of the reel. Null when it is fine. */
export function videoChangeProblem(change: SingleChange, reel: ProblemReel): string | null {
  if (change.kind === 'layout') {
    if (!reel.kit_ref) return 'This video is not in a reel template, so its layout cannot change part way.'
    const seconds = (reel.window_end ?? 0) - (reel.window_start ?? 0)
    const problem = layoutPartsProblem(change.parts, seconds > 0 ? seconds : reel.source_seconds ?? 0)
    if (problem) return problem
    if (sameLayoutParts(change.parts, storedLayoutParts(reel.layout_parts))) return change.parts.length ? 'The video already has those layouts.' : 'The video already follows its template throughout.'
    return null
  }
  if (change.kind === 'style') {
    const current = reel.kit_ref ?? reel.style_id ?? (reel.template ? `builtin:${reel.template}` : null)
    if (change.ref === current) return 'The video is already in that style.'
    if (reel.source_video_url === null) return 'The original clip was not kept, so the style cannot be changed. Swap in the clip again instead.'
    return null
  }
  if (change.kind === 'headline') {
    const headline = change.headline.trim()
    if (!headline) return 'Write a headline, or keep the one it has.'
    if (headline.length > REEL_HEADLINE_MAX_CHARS) return `Keep the headline to ${REEL_HEADLINE_MAX_CHARS} characters so it fits on the video.`
    if (headline === (reel.headline ?? '').trim()) return 'That is the headline it already has.'
    return null
  }
  if (change.kind === 'context') {
    // As it will be drawn: emoji are never drawn, so a line of only emoji is no line (review).
    const line = sanitizeReelHeadline(change.context)
    if (change.context.trim() && !line) return 'Write the line in words; emoji cannot be shown on the video.'
    if (line.length > REEL_CONTEXT_MAX_CHARS) return `Keep the line to ${REEL_CONTEXT_MAX_CHARS} characters so it fits under the headline.`
    if (line === (reel.context_line ?? '').trim()) return line ? 'That is the line it already has.' : 'The video has no line to take off.'
    // Refused before the approval is taken back or a render is paid for (review): a line that cannot go on.
    if (line && (!(reel.headline ?? '').trim() || reel.headline_note)) return 'The line goes under the headline, and this video has no headline on it.'
    return null
  }
  if (change.kind === 'trim') {
    const length = reel.source_seconds ?? 0
    const span = change.end - change.start
    if (!Number.isFinite(change.start) || !Number.isFinite(change.end) || change.start < 0 || change.end > length + 0.5) {
      return 'The trim has to stay inside the clip.'
    }
    const shortest = Math.min(REVIEW_TRIM_MIN_SECONDS, length)
    if (span < shortest - 0.01) return `A reel needs at least ${shortest} seconds.`
    if (span > REVIEW_TRIM_MAX_SECONDS + 0.01) return `A reel can be at most ${REVIEW_TRIM_MAX_SECONDS} seconds.`
    if (Math.abs(change.start - (reel.window_start ?? -1)) < 0.05 && Math.abs(change.end - (reel.window_end ?? -1)) < 0.05) {
      return 'That is the trim it already has.'
    }
    return null
  }
  if (!isInstagramOrTikTokUrl(change.url)) return 'Paste a link to an Instagram or TikTok video.'
  // An uploaded file names nobody: it can only be credited by the link or a typed handle. Refused here,
  // before the approval is taken back or anything is queued (review of ENG-569).
  if (change.storagePath && !handleFromPostUrl(change.url) && !change.account?.trim()) {
    return 'Say whose video it is (their @handle) — this link does not show it.'
  }
  return null
}

/** `@handle`, from whatever a person typed (`handle`, `@handle`, a profile link). */
export function normaliseHandle(raw: string): string {
  const trimmed = raw.trim().replace(/^https?:\/\/(www\.)?(instagram|tiktok)\.com\//i, '').replace(/[/?#].*$/, '')
  return `@${trimmed.replace(/^@+/, '')}`
}

/**
 * ENG-1503 — the day's watched clip a reviewer picked, as a swap. Refused unless it is a candidate of
 * this very day's hunt (same plan, so the same workspace), an Instagram or TikTok post, watched, and not
 * the clip the video already uses. A clean copy is credited to the ORIGINAL creator (ENG-1173): its
 * `analysis.credit` link is the provenance when there is one.
 */
async function swapForCandidate(service: SupabaseClient, loaded: Loaded, candidateId: string): Promise<Extract<VideoChange, { kind: 'swap' }> & { candidateId: string }> {
  const { data, error } = await service
    .from('editorial_video_candidates')
    .select('id, plan_id, client_workspace_id, status, platform, post_url, account, analysis, source_storage_path')
    .eq('id', candidateId)
    .maybeSingle()
  if (error) throw new Error(`editorial_video_candidates read failed: ${error.message}`)
  const row = data as { id: string; plan_id: string; client_workspace_id: string; status: string; platform: string; post_url: string; account: string; source_storage_path: string | null; analysis: { credit?: { post_url?: unknown; account?: unknown }; clean_plan?: { kind?: unknown } } | null } | null
  if (!row || row.plan_id !== loaded.planId || row.client_workspace_id !== loaded.plan.client_workspace_id) {
    throw new VideoReviewRefusedError('bad_change', 'That clip is not one of today’s videos for this newsroom.')
  }
  const notPickable = clipPickProblem({ status: row.status, source_storage_path: row.source_storage_path, clean_plan_kind: typeof row.analysis?.clean_plan?.kind === 'string' ? row.analysis.clean_plan.kind : null })
  if (notPickable) throw new VideoReviewRefusedError('bad_change', notPickable)
  if (loaded.reel.candidate_id === row.id) throw new VideoReviewRefusedError('bad_change', 'The video already uses that clip.')
  const credit = row.analysis?.credit
  const url = typeof credit?.post_url === 'string' && isInstagramOrTikTokUrl(credit.post_url) ? credit.post_url : row.post_url
  const account = typeof credit?.post_url === 'string' && url === credit.post_url && typeof credit.account === 'string' ? credit.account : row.account
  if (!isInstagramOrTikTokUrl(url)) throw new VideoReviewRefusedError('bad_change', 'Only an Instagram or TikTok clip can be used for the video.')
  return { kind: 'swap', url, ...(account ? { account } : {}), candidateId: row.id }
}

/** Ask for a change. Returns the reel to hand to a making slot. */
export async function requestVideoChange(
  service: SupabaseClient,
  params: { workspaceId: string; itemId: string; actorUserId: string; change: VideoChange; now: Date },
): Promise<{ reelId: string; approvalWithdrawn: boolean }> {
  const loaded = await load(service, params)
  const { reel } = loaded
  // ENG-1503 — a picked clip is a swap to the link and credit its row names.
  const picked = params.change.kind === 'clip' ? await swapForCandidate(service, loaded, params.change.candidateId) : null
  const asked: Exclude<VideoChange, { kind: 'clip' }> = picked ?? (params.change as Exclude<VideoChange, { kind: 'clip' }>)
  // ENG-1846 — several changes with only one part in them are that one change (its own checks and messages).
  const several = asked.kind === 'changes' ? changeParts(asked) : null
  const change: Exclude<VideoChange, { kind: 'clip' }> = several && several.length === 1 ? several[0] : asked
  // ENG-1148 — a video that FAILED (its download refused, our reader out of budget) can be rescued
  // with a different clip — an uploaded file or another link. Nothing else can change a failed video.
  const rescue = reel.status === 'failed' && !reel.content_output_id && change.kind === 'swap'
  if (!rescue && (reel.status !== 'ready' || !reel.content_output_id)) {
    throw new VideoReviewRefusedError('not_ready', 'Wait for the video to finish before changing it.')
  }
  if (reel.edit) throw new VideoReviewRefusedError('change_waiting', 'A change is already being made.')
  const problem = change.kind === 'changes' ? videoChangesProblem(change, reel) : videoChangeProblem(change, reel)
  if (problem) throw new VideoReviewRefusedError('bad_change', problem)
  // ENG-1625 review — a video style whose headline space plainly has no room for the line: refused here,
  // before the approval is taken back or a render is paid for. ENG-1846 — against the NEW headline when
  // it changes too; skipped when the style changes too (the new style's space is checked by the render).
  const askedLine = change.kind === 'context' ? change.context : change.kind === 'changes' && change.style === undefined ? change.context : undefined
  const lineHeadline = change.kind === 'changes' && change.headline !== undefined ? change.headline.trim() : reel.headline
  if (askedLine !== undefined && reel.kit_ref && lineHeadline && sanitizeReelHeadline(askedLine)) {
    const kit = await resolveVideoKit(service, reel.client_workspace_id, 'reel', reel.kit_ref).catch(() => null)
    const headline = lineHeadline
    const line = sanitizeReelHeadline(askedLine)
    // ENG-1548 — a style with a wide page: the line must fit whichever page the clip is drawn on.
    if (kit && reelPages(kit.kit).some((page) => !contextCanFitUnderHeadline(fullFrameKitPage(page, { keepWords: true }), 'reel', headline, line))) {
      throw new VideoReviewRefusedError('bad_change', 'This video\'s style has no room under its headline for that line. Try a shorter line or a shorter headline.')
    }
  }

  // ENG-1858 — parts in another layout need a reel TEMPLATE (the new style's, when it changes too):
  // refused here, before the approval is taken back or a render is paid for.
  const askedLayout = change.kind === 'layout' ? change.parts : change.kind === 'changes' ? change.layout : undefined
  if (askedLayout?.length) {
    const ref = change.kind === 'changes' && change.style !== undefined ? change.style : reel.kit_ref
    const kit = ref ? await resolveVideoKit(service, reel.client_workspace_id, 'reel', ref).catch(() => null) : null
    if (!kit || kit.wantedMissing || kit.ref !== ref || !isTemplateKit(kit.kit)) {
      throw new VideoReviewRefusedError('bad_change', 'Only a video in a reel template can change layout part way. Pick a template style first.')
    }
  }

  const requested = { requested_by: params.actorUserId, requested_at: params.now.toISOString() }
  const edit: ReelEdit = change.kind === 'headline'
    ? { kind: 'headline', headline: change.headline.trim(), ...requested }
    : change.kind === 'context'
      ? { kind: 'context', context: sanitizeReelHeadline(change.context), ...requested }
      : change.kind === 'trim'
        ? { kind: 'trim', start: Math.round(change.start * 10) / 10, end: Math.round(change.end * 10) / 10, ...requested }
        : change.kind === 'style'
          ? { kind: 'style', ref: change.ref, ...requested }
          : change.kind === 'layout'
            ? { kind: 'layout', parts: normaliseLayoutParts(change.parts), ...requested }
          : change.kind === 'changes'
            ? {
              kind: 'changes',
              ...(change.headline !== undefined ? { headline: change.headline.trim() } : {}),
              ...(change.context !== undefined ? { context: sanitizeReelHeadline(change.context) } : {}),
              ...(change.trim ? { trim: { start: Math.round(change.trim.start * 10) / 10, end: Math.round(change.trim.end * 10) / 10 } } : {}),
              ...(change.style !== undefined ? { style: change.style } : {}),
              ...(change.layout ? { layout: normaliseLayoutParts(change.layout) } : {}),
              ...requested,
            }
            : {
            kind: 'swap',
            url: change.url.trim(),
            ...(change.storagePath ? { storage_path: change.storagePath } : {}),
            ...(change.account ? { account: normaliseHandle(change.account) } : {}),
            ...(picked ? { candidate_id: picked.candidateId } : {}),
            ...requested,
          }

  // The video they approved is no longer the one that would post.
  const approvalWithdrawn = await clearApproval(service, loaded, params.workspaceId)
  const { data: claimed, error } = await service
    .from('editorial_reels')
    .update({ edit, edit_error: null, status: 'queued', updated_at: params.now.toISOString(), ...(rescue ? { error: null } : {}) })
    .eq('id', reel.id)
    .eq('status', rescue ? 'failed' : 'ready')
    .is('edit', null)
    .select('id')
    .maybeSingle()
  if (error) throw new Error(`editorial_reels change write failed: ${error.message}`)
  if (!claimed) {
    // The approval was still taken back above: say so in the record.
    if (approvalWithdrawn) {
      await recordEvent(service, {
        planId: loaded.planId, itemId: loaded.item.id, workspaceId: params.workspaceId,
        eventType: 'video_approval_withdrawn', actorKind: 'human', actorUserId: params.actorUserId,
        payload: { reason: 'a change was asked for while another was being made' },
      })
    }
    throw new VideoReviewRefusedError('change_waiting', 'A change is already being made.')
  }
  // An approval stamped between our read and the claim was for the video being replaced: take it
  // back now, whatever the snapshot said (review of ENG-1039).
  await clearApproval(service, { ...loaded, item: { ...loaded.item, video_approved_at: loaded.item.video_approved_at ?? 'unknown' } }, params.workspaceId)

  await recordEvent(service, {
    planId: loaded.planId,
    itemId: loaded.item.id,
    workspaceId: params.workspaceId,
    eventType: 'video_change_requested',
    actorKind: 'human',
    actorUserId: params.actorUserId,
    payload: { kind: edit.kind, ...(edit.kind === 'changes' ? { parts: Object.keys(reelEditParts(edit)) } : {}), approval_withdrawn: approvalWithdrawn },
  })
  return { reelId: reel.id, approvalWithdrawn }
}
