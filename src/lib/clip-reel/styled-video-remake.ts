/**
 * ENG-1271 (V7) — a person changes a style-matched video AFTER it was made, on its review card:
 * a page's words, one of a page's alternate clips, or no subtitles. Only the pages the change
 * touches are made again (their files are overwritten in place, so the video on screen stays whole
 * if the change fails), and the video waits for a person's approval again: an approved video that
 * changed is no longer approved. A change is free (the charge was settled when it was made).
 * ENG-1848 — several pages' words and the subtitles can go together in one remake (`made_changes`).
 *
 * A picked clip is watched first, like any searched clip: the row goes back to its hunt step, which
 * sends a video already made straight on to its make step (used or refused, with a note).
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { applyPlanEdit } from './styled-plan-edit'
import { readStyledRequest, type StyledRequest } from './styled-request'
import type { PlanDecision } from './styled-video-maker'
import { setDraftContent } from './styled-video-planner'

export type MadeEdit =
  | { action: 'edit_made_page'; index: number; headline?: string; body?: string }
  | { action: 'swap_made_clip'; index: number; postUrl: string }
  | { action: 'remove_subtitles' }
  /**
   * ENG-1848 — several pages' words, and the subtitles off, in ONE remake (Amna's "edit all elements in
   * one go", ENG-1846). Every part is checked before anything is written; one bad part refuses them all.
   * A clip swap is never in a batch: its clip is watched first, on its own.
   */
  | { action: 'made_changes'; pages: ReadonlyArray<{ index: number; headline?: string; body?: string }>; removeSubtitles?: boolean }

type Applied = { ok: true; request: StyledRequest; stage: 'making' | 'planning' } | { ok: false; error: string }

/** ENG-1848 — every part of a batch, applied in turn; the first refusal names its page. PURE. */
function applyMadeChanges(request: StyledRequest, edit: Extract<MadeEdit, { action: 'made_changes' }>): Applied {
  const indexes = edit.pages.map((p) => p.index)
  if (indexes.length === 0 && !edit.removeSubtitles) return { ok: false, error: 'Change something first.' }
  if (new Set(indexes).size !== indexes.length) return { ok: false, error: 'Each page can be changed once per remake.' }
  let next = request
  for (const page of edit.pages) {
    const done = applyMadeEdit(next, { action: 'edit_made_page', ...page })
    if (!done.ok) return { ok: false, error: `Page ${page.index + 1}: ${done.error}` }
    next = done.request
  }
  if (edit.removeSubtitles) {
    const done = applyMadeEdit(next, { action: 'remove_subtitles' })
    if (!done.ok) return done
    next = done.request
  }
  return { ok: true, stage: 'making', request: next }
}

/** The request with the change applied and the pages to make again dropped from `made`. PURE. */
export function applyMadeEdit(request: StyledRequest, edit: MadeEdit): Applied {
  const pages = request.plan.pages
  if (edit.action === 'made_changes') return applyMadeChanges(request, edit)
  if (edit.action === 'remove_subtitles') {
    if (!request.subtitles) return { ok: false, error: 'This video has no subtitles.' }
    const video = (i: number) => pages[i]?.kind === 'video'
    if (!pages.some((_, i) => video(i))) return { ok: false, error: 'This video has no video pages.' }
    return { ok: true, stage: 'making', request: { ...request, subtitles: false, made: request.made.filter((m) => !video(m.index)) } }
  }
  if (edit.action === 'edit_made_page') {
    const done = applyPlanEdit(request, { action: 'edit_page', index: edit.index, headline: edit.headline, body: edit.body })
    if (!done.ok) return done
    return { ok: true, stage: 'making', request: { ...done.request, made: done.request.made.filter((m) => m.index !== edit.index) } }
  }
  // A finished photo page stays a photo page: its video charge was given back when it was made.
  if (pages[edit.index]?.kind !== 'video') return { ok: false, error: 'Only a page that shows a clip can swap it.' }
  const done = applyPlanEdit(request, { action: 'swap_clip', index: edit.index, postUrl: edit.postUrl })
  if (!done.ok) return done
  // The plan stays approved: the hunt watches the clip, then hands the video straight to its make step.
  return { ok: true, stage: 'planning', request: done.request }
}

/** Apply a person's change to a finished video. The caller has checked the person and the workspace. */
export async function editMadeVideo(
  service: SupabaseClient,
  input: { pieceId: string; workspaceId: string; edit: MadeEdit; dispatchMake: (reelId: string) => Promise<unknown>; dispatchHunt: (reelId: string) => Promise<unknown> },
): Promise<PlanDecision> {
  const { data: piece } = await service.from('content_outputs').select('client_workspace_id, review_status, content').eq('id', input.pieceId).maybeSingle()
  const p = piece as { client_workspace_id?: string | null; review_status?: string; content?: { kind?: unknown; plan_status?: unknown; styled_reel_id?: unknown } } | null
  if (!p || p.client_workspace_id !== input.workspaceId || p.content?.kind !== 'styled_video' || typeof p.content.styled_reel_id !== 'string') {
    return { ok: false, status: 404, error: 'This is not a style-matched video.' }
  }
  if (p.content.plan_status !== 'made') return { ok: false, status: 409, error: 'The video is still being made. Try again when it shows here.' }
  if (p.review_status !== 'pending_review' && p.review_status !== 'approved') {
    return { ok: false, status: 409, error: p.review_status === 'published' ? 'This video was posted, so it can no longer change.' : 'This video can no longer change.' }
  }
  const { data } = await service.from('editorial_reels').select('id, client_workspace_id, status, content_output_id, styled, updated_at').eq('id', p.content.styled_reel_id).maybeSingle()
  const row = data as { id: string; client_workspace_id: string; status: string; content_output_id: string | null; styled: unknown; updated_at: string } | null
  const request = row ? readStyledRequest(row.styled) : null
  if (!row || !request || row.client_workspace_id !== input.workspaceId || row.content_output_id !== input.pieceId || request.draftPieceId !== input.pieceId) {
    return { ok: false, status: 404, error: 'This is not a style-matched video.' }
  }
  if (row.status !== 'ready') return { ok: false, status: 409, error: 'A change is already being made. Try again when it shows here.' }

  const applied = applyMadeEdit(request, input.edit)
  if (!applied.ok) return { ok: false, status: 422, error: applied.error }
  const swapping = applied.stage === 'planning'

  // The row first, only over the video as it was read: a second change at the same moment loses
  // here and touches nothing. Its pages are made under new names; the video as it is now is kept
  // whole to put back if the change fails.
  const next: StyledRequest = {
    ...applied.request,
    remakeRev: (request.remakeRev ?? 0) + 1,
    restore: { plan: request.plan, subtitles: request.subtitles, made: request.made, reviewStatus: p.review_status },
  }
  const { data: moved } = await service.from('editorial_reels')
    .update({ status: 'queued', chat_stage: applied.stage, claimed_at: null, styled: next, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('status', 'ready').eq('updated_at', row.updated_at)
    .select('id').maybeSingle()
  if (!moved) return { ok: false, status: 409, error: 'The video changed meanwhile. Look again, then change it.' }
  // From here it cannot be approved or posted (both need plan_status made), and the card shows the change.
  await setDraftContent(service, input.pieceId, { plan_status: swapping ? 'swapping' : 'remaking' })
  await service.from('content_outputs').update({ review_status: 'pending_review' }).eq('id', input.pieceId).in('review_status', ['pending_review', 'approved'])
  // A lost hand-off is the minute sweep's: the row is queued at its stage.
  await (swapping ? input.dispatchHunt(row.id) : input.dispatchMake(row.id)).catch(() => undefined)
  const several = input.edit.action === 'made_changes' && input.edit.pages.length + (input.edit.removeSubtitles ? 1 : 0) > 1
  return {
    ok: true,
    message: swapping
      ? 'Checking the clip you picked, then making the page again.'
      : several ? 'Making your changes. The updated video shows here in a minute or two.' : 'Making your change. The updated video shows here in a minute or two.',
  }
}
