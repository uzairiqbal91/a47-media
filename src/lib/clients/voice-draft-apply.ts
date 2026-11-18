import type { SupabaseClient } from '@supabase/supabase-js'

import { promoteDraftAndRegen } from './lens-draft-promotion'

/**
 * ENG-481 round 2 / ENG-2131 — "Apply without review": a held voice draft on a LIVE workspace goes in front
 * of the writer, skipping the lens review.
 *
 * Two doors use it: the Brand screen (`voice-guide/settle` with `skipReview`) and staff in chat
 * (`set_up_brand_voice` with `approveVersionId` on a Mission Control brand). Both callers authorize first
 * (staff only); this only holds the rules both must share:
 *
 *   - LIVE only. The onboarding gate (the voice will not release with open findings) gets no bypass, and
 *     going live stays `markMasterDefinitive`'s job: `promoteDraftAndRegen` never touches onboarding_status.
 *   - The caller names the version it showed. Two staff can be on one client: one saves a draft, the other
 *     applies. Promoting "whatever is current" would put the first one's words in front of the writer under
 *     the second's name, so a different id is `changed`.
 *   - It promotes AND rebuilds the rules, through the one helper the review's apply uses.
 */
export type ApplyWithoutReviewOutcome =
  | { status: 'not_live' }
  /** The version asked for is not the current one. */
  | { status: 'changed'; currentVersion: number }
  | { status: 'promoted'; regenStarted: boolean }
  /** The promotion RPC refused. */
  | { status: 'refused'; reason: 'no_am' | 'stale' | 'not_found' }

export async function applyVoiceDraftWithoutReview(
  client: SupabaseClient,
  params: {
    workspaceId: string
    live: boolean
    askedVersionId: string | null
    /** The current master version, resolved by the caller from the server's own read. */
    current: { lensId: string; versionId: string; versionNumber: number }
    actorUserId: string
  },
): Promise<ApplyWithoutReviewOutcome> {
  if (!params.live) return { status: 'not_live' }
  if (!params.askedVersionId || params.askedVersionId !== params.current.versionId) {
    return { status: 'changed', currentVersion: params.current.versionNumber }
  }
  const outcome = await promoteDraftAndRegen(client, {
    workspaceId: params.workspaceId,
    lensId: params.current.lensId,
    versionId: params.current.versionId,
    actorUserId: params.actorUserId,
  })
  if (outcome.status !== 'promoted') return { status: 'refused', reason: outcome.status }
  return { status: 'promoted', regenStarted: outcome.regenStarted }
}
