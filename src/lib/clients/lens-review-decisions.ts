/**
 * ENG-404 U13 (R22; KD13) — one card decision, recorded as it is made.
 *
 * Per-card rather than batched at Finish, because an operator reading twelve findings will be
 * interrupted, and losing eleven considered decisions to a closed tab is how a review stops being
 * used. Reopening rehydrates from these rows.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type FindingOutcome = 'accepted' | 'accepted_edited' | 'rejected'

export const FINDING_OUTCOMES: readonly FindingOutcome[] = ['accepted', 'accepted_edited', 'rejected']

export function isFindingOutcome(v: unknown): v is FindingOutcome {
  return typeof v === 'string' && (FINDING_OUTCOMES as readonly string[]).includes(v)
}

export type RecordDecisionResult =
  | { status: 'ok' }
  | { status: 'not_found' }
  | { status: 'edit_requires_wording' }
  | { status: 'already_applied' }

/**
 * Record one operator decision.
 *
 * `actorUserId` comes from the verified session, never a request field (KTD6) — this row is the
 * record of WHO agreed to change a client's voice.
 */
export async function recordFindingDecision(
  client: SupabaseClient,
  params: {
    workspaceId: string
    runId: string
    findingId: string
    outcome: FindingOutcome
    editedRewrite?: string | null
    actorUserId: string
  },
): Promise<RecordDecisionResult> {
  const trimmed = params.editedRewrite?.trim() ?? ''

  // The DB CHECK enforces this too. Checked here so the operator gets a sentence instead of a 500,
  // and so the failure names the actual problem rather than a constraint name.
  if (params.outcome === 'accepted_edited' && trimmed === '') {
    return { status: 'edit_requires_wording' }
  }

  // The run must belong to this workspace AND still be open. Re-deciding a card after Finish would
  // leave the stored decisions disagreeing with the lens version that was already written from them.
  const { data: run, error: runErr } = await client
    .from('lens_review_runs')
    .select('id, walkthrough_finished_at')
    .eq('id', params.runId)
    .eq('client_workspace_id', params.workspaceId)
    .maybeSingle()

  if (runErr) throw new Error(`lens review decision failed: ${runErr.message}`)
  if (!run) return { status: 'not_found' }
  if ((run as { walkthrough_finished_at: string | null }).walkthrough_finished_at) {
    return { status: 'already_applied' }
  }

  const { data, error } = await client
    .from('lens_review_findings')
    .update({
      outcome: params.outcome,
      // Cleared on accept/reject so a decision changed from edited to accepted cannot leave stale
      // operator wording behind for the apply path to pick up.
      edited_rewrite: params.outcome === 'accepted_edited' ? trimmed : null,
      decided_by: params.actorUserId,
      decided_at: new Date().toISOString(),
    })
    .eq('id', params.findingId)
    .eq('run_id', params.runId)
    .select('id')
    .maybeSingle()

  if (error) throw new Error(`lens review decision failed: ${error.message}`)
  return data ? { status: 'ok' } : { status: 'not_found' }
}
