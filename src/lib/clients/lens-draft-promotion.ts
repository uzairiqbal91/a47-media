import type { SupabaseClient } from '@supabase/supabase-js'

import { promoteMasterLens, type PromotionResult } from './master-lens-definitive'
import { enqueueGuidelineRegen } from './enqueue-guideline-regen'

/**
 * ENG-481 round 2 — a held voice draft goes live: promote it, then rebuild the rules from it.
 *
 * ─── One implementation, two doors ───
 *
 * On a live workspace a saved voice edit is a draft (`save_master_lens_version` with
 * `p_carry_definitive = false`). Two things end the hold: the lens review being applied or
 * cleared (`lens-review-apply.ts`), and a staffer choosing "Apply without review"
 * (`voice-guide/settle`). Both must do exactly the same two writes in the same order, so both
 * call this. A second hand-written sequence is how one door forgets the regeneration.
 *
 * ─── Promote first, then regenerate ───
 *
 * `promoteMasterLens` is the promote-only RPC: it never touches `onboarding_status`, which
 * `markMasterDefinitive` does and which is the go-live receipt's job alone. The regeneration is
 * enqueued with `savedFromLiveWorkspace: true` — the workflow's own promotion step finds the row
 * already definitive, reports `promoted`, and rebuilds; that idempotence is what lets the same
 * workflow serve saves that carried definitive and drafts promoted here.
 *
 * ─── Every non-`ok` status is returned, never swallowed ───
 *
 * `stale` means the version handed in is no longer current (someone saved again — their draft is
 * the one to apply now); `no_am` means the workspace has no account manager to attribute the
 * promotion to; `not_found` means the version is gone. Each wants a different sentence from the
 * operator's point of view, and an apply that reported `ok` over any of them would leave the
 * writer on the old voice with nothing on screen saying so.
 */
export type DraftPromotionOutcome =
  | { status: 'promoted'; regenStarted: boolean }
  | { status: 'stale' }
  | { status: 'no_am' }
  | { status: 'not_found' }

export async function promoteDraftAndRegen(
  client: SupabaseClient,
  params: {
    workspaceId: string
    lensId: string
    /** The version to put in front of the writer — the current one, resolved by the caller. */
    versionId: string
    actorUserId: string
  },
): Promise<DraftPromotionOutcome> {
  const promotion: PromotionResult = await promoteMasterLens(client, {
    workspaceId: params.workspaceId,
    lensId: params.lensId,
    targetVersionId: params.versionId,
    changedByUserId: params.actorUserId,
  })

  if (promotion.status === 'stale') return { status: 'stale' }
  if (promotion.status === 'no_am') return { status: 'no_am' }
  if (promotion.status === 'not_found') return { status: 'not_found' }

  const regen = await enqueueGuidelineRegen({
    workspaceId: params.workspaceId,
    lensId: params.lensId,
    versionId: params.versionId,
    savedByUserId: params.actorUserId,
    savedFromLiveWorkspace: true,
  })

  return { status: 'promoted', regenStarted: regen.started }
}
