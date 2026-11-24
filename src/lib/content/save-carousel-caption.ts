/**
 * ENG-2325 — the ONE save for a carousel's (or single graphic's) caption, `carousel_copy.caption`.
 *
 * The piece view's caption editor and post_it both call it. Everything that shows or posts the caption
 * reads that field, so a save is seen everywhere. The write is `save_carousel_caption` (20261124_01):
 * only the caption key, only over the caption the person was looking at.
 *
 * - An approved piece stays approved (Andre, 24 Nov). A regulated client's piece goes back to review.
 * - A regulated client's required disclaimer, once on the piece, is put back if the edit dropped it.
 * - A published, posted or rejected piece is never changed, nor a regulated one that went to publishing:
 *   its approved words are bound to the approval, and an edit there could never be published or resubmitted.
 *
 * The CALLER authorizes the person for the workspace before calling.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { extractDisclaimerBlock } from '@/lib/compliance/disclaimers'
import { onContentEdited, voidApprovalForEdit } from '@/lib/compliance/gate'
import { composeDisclosedCaption } from '@/lib/compliance/graphic-caption'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { appendPieceVersion, readPieceLogSnapshot, resolveCreator } from '@/lib/content/content-log'
import { isMissingFunction } from '@/lib/content/write-carousel-copy'
import { recheckCaptionNumbers } from '@/lib/content/source-numbers'
import { instagramCaptionProblem } from '@/lib/social/instagram-caption'

export const CAPTION_LOG_LINE = 'Edited the caption.'

export type CarouselCaptionSave =
  | {
      status: 'saved'
      caption: string
      reviewStatus: string | null
      disclaimerKept: boolean
      /** Figures this caption brought in that the piece's sources do not hold. */
      unbackedNumbers: string[]
    }
  /** The same words are already saved: nothing was written. */
  | { status: 'unchanged'; caption: string; reviewStatus: string | null; disclaimerKept: boolean; unbackedNumbers: string[] }
  /** Someone else changed it meanwhile. `caption` is the one saved now. */
  | { status: 'stale'; caption: string }
  /** Instagram would refuse it, or it is empty. */
  | { status: 'refused'; message: string }
  /** Published, posted or being posted; rejected; or a regulated piece that went to publishing. */
  | { status: 'locked'; reason: 'posted' | 'rejected' | 'regulated_publish' }
  /** Superseded, not a carousel caption, gone, or the migration is missing. */
  | { status: 'not_current' | 'unsupported' | 'not_found' | 'unavailable' }

export async function saveCarouselCaption(
  service: SupabaseClient,
  input: {
    workspaceId: string
    contentOutputId: string
    caption: string
    /** The caption the person was looking at ('' when there was none). */
    expected: string
    actorUserId: string
  },
): Promise<CarouselCaptionSave> {
  const typed = input.caption.trim()
  if (!typed) return { status: 'refused', message: 'Write a caption first.' }

  const { data, error } = await service
    .from('content_outputs')
    .select('carousel_copy, reviewed_at')
    .eq('id', input.contentOutputId)
    .eq('client_workspace_id', input.workspaceId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return { status: 'not_found' }

  // The disclaimer the compliance gate put on this piece lives in the caption: never lost by an edit.
  const piece = data as { carousel_copy?: unknown; reviewed_at?: string | null }
  const caption = composeDisclosedCaption(typed, extractDisclaimerBlock(piece.carousel_copy))
  const disclaimerKept = caption !== typed
  const problem = instagramCaptionProblem(caption)
  if (problem) {
    return { status: 'refused', message: disclaimerKept ? `With the required disclaimer added: ${problem}` : problem }
  }

  // Andre, 24 Nov — the number check runs again on every save (no model call). It never blocks the save
  // or the approval: a new figure nobody's sources hold only waits, at an unattended post, for a person.
  const regulated = await isRegulatedWorkspace(service, input.workspaceId)
  const numbers = recheckCaptionNumbers(piece.carousel_copy, caption, piece.reviewed_at ?? null)

  const save = () => service.rpc('save_carousel_caption', {
    p_output_id: input.contentOutputId,
    p_workspace_id: input.workspaceId,
    p_expected: input.expected,
    p_caption: caption,
    p_back_to_review: regulated,
    p_caption_check: numbers,
  })
  let { data: result, error: saveError } = await save()
  // Everything else allows the save: void the open approval, then save. A publish that started first
  // wins (the void is refused), and the second call answers `locked`.
  if (!saveError && (result as { outcome?: string } | null)?.outcome === 'approval_open') {
    await voidOpenApproval(service, input)
    ;({ data: result, error: saveError } = await save())
  }
  if (saveError) {
    if (isMissingFunction(saveError)) return { status: 'unavailable' }
    throw new Error(saveError.message)
  }
  const row = (result ?? {}) as { outcome?: string; caption?: string; review_status?: string | null; compliance_status?: string | null }
  switch (row.outcome) {
    case 'saved':
    case 'unchanged':
      if (row.outcome === 'saved') await afterSave(service, input)
      return {
        status: row.outcome,
        caption,
        reviewStatus: row.review_status ?? null,
        disclaimerKept,
        // A regulated client's piece is never held for this: its compliance approver decides.
        unbackedNumbers: row.outcome === 'saved' && !regulated ? numbers?.unapproved ?? [] : [],
      }
    case 'stale':
      return { status: 'stale', caption: row.caption ?? '' }
    case 'locked':
      return { status: 'locked', reason: row.compliance_status ? 'regulated_publish' : row.review_status === 'rejected' ? 'rejected' : 'posted' }
    case 'not_current':
    case 'unsupported':
    case 'not_found':
      return { status: row.outcome }
    default:
      // Includes an approval that could not be voided: nothing was saved.
      throw new Error(`save_carousel_caption answered ${row.outcome ?? 'nothing'}`)
  }
}

/** Compare-and-set on the piece's version, against a publish or an approval landing now. Never throws. */
async function voidOpenApproval(
  service: SupabaseClient,
  input: { contentOutputId: string; actorUserId: string },
): Promise<void> {
  try {
    const { data, error } = await service.from('compliance_pieces').select('id, version').eq('content_output_id', input.contentOutputId).maybeSingle()
    if (error) throw new Error(error.message)
    const piece = data as { id: string; version: number } | null
    if (piece) await voidApprovalForEdit(service, { pieceId: piece.id, userId: input.actorUserId, reason: 'content edited', expectedVersion: piece.version })
  } catch (error) {
    console.warn('[carousel-caption] open approval not voided', { contentOutputId: input.contentOutputId, error: error instanceof Error ? error.message : 'unknown' })
  }
}

/** The caption is saved: void a regulated approval, then log who changed it and when. Neither undoes the save. */
async function afterSave(
  service: SupabaseClient,
  input: { contentOutputId: string; actorUserId: string },
): Promise<void> {
  try {
    await onContentEdited(service, input.contentOutputId, input.actorUserId)
  } catch (error) {
    // The compliance hash covers the caption, so a missed void is still refused at publish.
    console.error('[carousel-caption] compliance edit hook failed', { contentOutputId: input.contentOutputId, error: error instanceof Error ? error.message : 'unknown' })
  }
  try {
    const at = new Date().toISOString()
    const [snapshot, maker, selected] = await Promise.all([
      readPieceLogSnapshot(service, input.contentOutputId),
      resolveCreator(service, input.actorUserId),
      service.from('content_render_variants').select('id').eq('content_output_id', input.contentOutputId).eq('is_selected', true).maybeSingle(),
    ])
    const variantId = (selected.data as { id?: unknown } | null)?.id
    await appendPieceVersion(service, snapshot, {
      createdBy: maker.createdBy,
      createdByKind: maker.createdByKind,
      changed: CAPTION_LOG_LINE,
      key: `caption:${at}`,
      generatedAt: at,
      // Same pictures as before: the version it replaces keeps them.
      ...(typeof variantId === 'string' ? { previousVariantId: variantId } : {}),
    })
  } catch (error) {
    console.error('[carousel-caption] version log failed', { contentOutputId: input.contentOutputId, error: error instanceof Error ? error.message : 'unknown' })
  }
  console.info('[carousel-caption] saved', { contentOutputId: input.contentOutputId, actorUserId: input.actorUserId })
}
