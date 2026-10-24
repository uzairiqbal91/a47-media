/**
 * ENG-1271 (V7) — a person changes a style-matched video's PLAN on its card before approving it:
 * edits a page's words, removes a story page, or picks one of a page's alternate clips. Only while
 * the plan waits for a person (queued, plan_ready); every write is conditional on that, so a plan
 * approved, turned down or expired at the same moment is never changed under it.
 *
 * A picked clip is not used blind: the plan goes back to its hunt step, which watches the clip like
 * any searched one (the story, the brand's rules, never-repost) and shows the plan again on the same
 * draft piece — with the new clip, or with the old one and a note saying why the pick was refused.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { StyledClip, StyledPage, StyledRequest } from './styled-request'
import { clipsOfPage, waitingPlan, type PlanDecision } from './styled-video-maker'
import { planPieceSummary, setDraftContent } from './styled-video-planner'

export const PLAN_HEADLINE_MAX = 140
export const PLAN_BODY_MAX = 320

export type PlanEdit =
  | { action: 'edit_page'; index: number; headline?: string; body?: string }
  | { action: 'remove_page'; index: number }
  | { action: 'swap_clip'; index: number; postUrl: string }

/**
 * ENG-1602 — the page's clip shows its own words (a headline card, a name banner, graphics): a person
 * may leave our headline off, as a reel on a clip with its own headline has none (ENG-1504). PURE.
 */
export function clipShowsOwnWords(pages: readonly StyledPage[], index: number): boolean {
  // A one-video carousel's slides share one clip's bands: only those shown in this slide's part count.
  const inWindow = (clip: StyledClip) => (clip.textBands ?? []).some((b) => (b.from == null || b.from < clip.window.endSeconds) && (b.to == null || b.to > clip.window.startSeconds))
  return clipsOfPage(pages, index).some((clip) => Boolean(inWindow(clip) || clip.ownSubtitleRows?.length || clip.graphics))
}

type Applied = { ok: true; request: StyledRequest; freed: StyledClip[]; rehunt: boolean } | { ok: false; error: string }

/** The plan with one edit applied, the clips it no longer holds, and whether it must be hunted again. PURE. */
export function applyPlanEdit(request: StyledRequest, edit: PlanEdit): Applied {
  const pages = request.plan.pages
  const page = pages[edit.index]
  if (!page) return { ok: false, error: 'That page is not in the plan.' }
  const withPages = (next: StyledPage[]): StyledRequest => ({ ...request, plan: { ...request.plan, pages: next } })

  if (edit.action === 'edit_page') {
    const headline = edit.headline === undefined ? page.headline : edit.headline.trim()
    const body = edit.body === undefined ? page.body : edit.body.trim()
    if (page.role !== 'end' && !headline && !clipShowsOwnWords(pages, edit.index)) return { ok: false, error: 'A page needs a headline.' }
    if (headline.length > PLAN_HEADLINE_MAX) return { ok: false, error: `A headline fits ${PLAN_HEADLINE_MAX} characters.` }
    if (body.length > PLAN_BODY_MAX) return { ok: false, error: `The text fits ${PLAN_BODY_MAX} characters.` }
    return { ok: true, request: withPages(pages.map((p, i) => (i === edit.index ? { ...p, headline, body } : p))), freed: [], rehunt: false }
  }

  if (edit.action === 'remove_page') {
    if (page.role !== 'inside') return { ok: false, error: 'Only a story page can be removed.' }
    if (pages.filter((p) => p.role === 'inside').length <= 1) return { ok: false, error: 'A carousel keeps at least one story. Turn the plan down instead.' }
    const removedNumber = edit.index + 1
    const kept = pages.filter((_, i) => i !== edit.index).map((p) => {
      if (!p.useClipOfPage) return p
      if (p.useClipOfPage > removedNumber) return { ...p, useClipOfPage: p.useClipOfPage - 1 }
      if (p.useClipOfPage < removedNumber) return p
      // The cover showed the removed page's clip: it borrows the next page that has one, else shows a photo.
      const next = pages.findIndex((q, i) => i !== edit.index && q.role === 'inside' && q.clip)
      if (next < 0) return { ...p, kind: 'photo' as const, useClipOfPage: undefined, clipNote: 'No story has a clip, so the cover is a photo.' }
      return { ...p, useClipOfPage: (next > edit.index ? next - 1 : next) + 1 }
    })
    // ENG-1279 — a cover with no clip shows a remaining story's checked photo, never the removed
    // story's, and never an unchecked one (a photo page with neither photo nor note fell back to it).
    const firstPhoto = kept.find((p) => p.role === 'inside' && p.photo)?.photo
    const covered = kept.map((p) => (p.role !== 'cover' || p.kind === 'video' ? p
      : firstPhoto ? { ...p, kind: 'photo' as const, photo: firstPhoto, photoNote: undefined }
        : { ...p, kind: 'text' as const, photo: undefined, photoNote: 'No story has a checked photo, so the cover shows text.' }))
    // ENG-1297 — a one-video carousel's slides share one kept file: a removed slide frees only a file
    // no slide left (nor the request's whole video) still uses.
    const stillUsed = new Set([...covered.flatMap((p) => [p.clip, ...p.moreClips]), request.moments?.base].filter((c): c is StyledClip => Boolean(c)).map((c) => c.storagePath))
    const freed = [page.clip, ...page.moreClips].filter((c): c is StyledClip => Boolean(c) && !stillUsed.has(c!.storagePath))
    return { ok: true, request: withPages(covered), freed, rehunt: false }
  }

  const pick = page.alternates.find((a) => a.postUrl === edit.postUrl)
  if (!pick) return { ok: false, error: 'That clip is not one of this page\'s alternates.' }
  if (page.role === 'end' || page.useClipOfPage) return { ok: false, error: 'This page shows no clip of its own.' }
  return { ok: true, request: withPages(pages.map((p, i) => (i === edit.index ? { ...p, swapTo: pick, swapNote: undefined } : p))), freed: [], rehunt: true }
}

/** Apply a person's edit to a waiting plan. The caller has checked the person and the workspace. */
export async function editStyledPlan(
  service: SupabaseClient,
  input: { pieceId: string; workspaceId: string; edit: PlanEdit; dispatchHunt: (reelId: string) => Promise<unknown> },
): Promise<PlanDecision> {
  const found = await waitingPlan(service, input.pieceId, input.workspaceId)
  if ('ok' in found) return found
  const { row, request } = found
  const applied = applyPlanEdit(request, input.edit)
  if (!applied.ok) return { ok: false, status: 422, error: applied.error }

  const next: StyledRequest = applied.rehunt ? { ...applied.request, plan: { ...applied.request.plan, status: 'hunting' } } : applied.request
  const { data: moved } = await service.from('editorial_reels')
    .update({ styled: next, ...(applied.rehunt ? { chat_stage: 'planning' } : {}), updated_at: new Date().toISOString() })
    // Only over the plan it read: a change or decision in between makes this one look again (409).
    .eq('id', row.id).eq('status', 'queued').eq('chat_stage', 'plan_ready').eq('updated_at', row.updated_at ?? '')
    .select('id').maybeSingle()
  if (!moved) return { ok: false, status: 409, error: 'The plan changed or was decided meanwhile. Look again, then change it.' }

  if (applied.freed.length) {
    const { deleteVideoFromStorage } = await import('@/lib/storage/upload-video')
    for (const clip of applied.freed) await deleteVideoFromStorage(clip.storagePath, clip.storageProvider as never, service).catch(() => undefined)
  }
  await setDraftContent(service, input.pieceId, {
    pages: planPieceSummary(next.plan.pages),
    ...(applied.rehunt ? { plan_status: 'swapping' } : {}),
  })
  if (applied.rehunt) {
    // A lost hand-off is the minute sweep's: the row is queued at the planning stage.
    await input.dispatchHunt(row.id).catch(() => undefined)
    return { ok: true, message: 'Checking the clip you picked. The plan shows again here in a minute or two.' }
  }
  return { ok: true, message: input.edit.action === 'remove_page' ? 'Page removed.' : 'Saved.' }
}
