import type { SupabaseClient } from '@supabase/supabase-js'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

/**
 * What the unlock attempt did (U9a · R15, R32).
 *
 * Present on EVERY `DefinitiveResult` variant, not optional, so a caller cannot forget the case
 * where promotion succeeded and the unlock did not.
 *
 *   `unlocked`         — this call flipped the workspace to `onboarded`.
 *   `already_unlocked` — the workspace was already `onboarded`; the CAS matched nothing.
 *   `not_applicable`   — promotion did not reach a state that unlocks (not_found / stale / no_am).
 *   `skipped`          — the lens is not scoped to a workspace (a legacy operator lens).
 *   `failed`           — the flip was attempted and errored. An ops alert has been raised.
 */
export type UnlockOutcome =
  | 'unlocked'
  | 'already_unlocked'
  | 'not_applicable'
  | 'skipped'
  | 'failed'

/** Ops-alert class for a promotion that succeeded while its unlock did not. */
export const WORKSPACE_UNLOCK_FAILURE_KIND = 'workspace_unlock_failure'

/**
 * Business logic for `POST /api/clients/[workspaceId]/master-lens/[lensId]/definitive` (U7).
 *
 * Promotes a Master House Lens version to Definitive — the bar above which
 * the writer agent is allowed to publish autonomously. The atomic flip
 * (clear-prior-Definitive + set-target-Definitive + lens_id pointer +
 * audit row) runs inside the `promote_master_to_definitive` Postgres
 * function so two AMs racing on the same workspace can't leave the data
 * in a "no current Definitive" or "two current Definitives" state.
 *
 * Per `docs/solutions/code-review/pr216-credit-billing-anti-pattern-rejected.md`,
 * we destructure `{ data, error }` from `.rpc()` calls and never wrap in
 * try/catch — Postgres errors get surfaced as a thrown helper error so the
 * route layer can map them to 500.
 */

export type DefinitiveResult =
  | {
      status: 'ok'
      definitiveVersionId: string
      definitiveAt: string
      amName: string | null
      unlock: UnlockOutcome
    }
  | { status: 'not_found'; unlock: UnlockOutcome }
  | { status: 'stale'; unlock: UnlockOutcome }
  | {
      status: 'already_definitive'
      definitiveVersionId: string
      amName: string | null
      unlock: UnlockOutcome
    }
  // U6 (2026-05-12): the parent client_workspaces row has am_user_id IS NULL.
  // Enforced inside `promote_master_to_definitive` — the CRM cannot ship a
  // content-generation lens for a client without naming who owns it.
  | { status: 'no_am'; unlock: UnlockOutcome }

/** Shape of a single row returned by the `promote_master_to_definitive` fn. */
interface PromoteRow {
  status: 'ok' | 'not_found' | 'stale' | 'already_definitive' | 'no_am'
  definitive_version_id: string | null
  definitive_at: string | null
  am_name: string | null
  previous_definitive_version_id: string | null
}

/**
 * Flip the promoted lens's workspace to `onboarded` (U9a · R15, R17, R31, R32, KTD14).
 *
 * ─── Why it lives here and not in either route ───
 *
 * Two routes promote — the automatic one inside the master lens generate route and the manual one —
 * and a third caller exists in `scripts/backfill-house-lens-prompts.ts`. All three go through
 * `markMasterDefinitive`, so KTD14 puts the flip here: wiring one route would leave every lens
 * promoted through the other permanently locked, with nothing to say so.
 *
 * ─── Why the workspace is DERIVED, never taken from the caller ───
 *
 * `markMasterDefinitive` receives `params.workspaceId` and has never used it — the RPC keys on
 * `lensId` alone. Reading the workspace off the request would let a caller unlock a workspace by
 * naming it next to someone else's lens id, which is AE6 exactly. The workspace is read from
 * `lenses.client_workspace_id`, which U1's `lenses_block_client_gate_writes_trg` makes
 * service-role-only, together with `lenses.lens_type` — so both inputs to R17 are server-owned.
 *
 * ─── Why it fires on `already_definitive` too ───
 *
 * `promote_master_to_definitive` returns early on `already_definitive` before touching the
 * workspace. If the flip only ran on `ok`, a promotion whose unlock failed could never be repaired:
 * every retry would hit the early return and skip the flip forever. Firing on both is what makes
 * R32's retry a real recovery rather than a button that reports success and changes nothing.
 *
 * ─── Why it never throws ───
 *
 * Promotion has already succeeded and committed by the time this runs. Throwing would report a
 * completed promotion as a failure and invite an operator to redo it. The failure is surfaced
 * instead: an `ops_alerts` row plus `unlock: 'failed'` on the result, which the completion banner
 * renders. That is the shape
 * `docs/solutions/conventions/a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md`
 * prescribes — keep the contract, add the side-channel.
 */
async function unlockWorkspaceForPromotedLens(
  client: SupabaseClient,
  lensId: string,
): Promise<UnlockOutcome> {
  const { data: lensRow, error: lensErr } = await client
    .from('lenses')
    .select('client_workspace_id, lens_type')
    .eq('id', lensId)
    .maybeSingle()

  if (lensErr) {
    await reportUnlockFailure(client, lensId, `lens lookup failed: ${lensErr.message}`)
    return 'failed'
  }

  const lens = lensRow as { client_workspace_id?: string | null; lens_type?: string | null } | null

  // A legacy operator lens (no workspace) or a non-master lens promotes without unlocking anything.
  // Not a failure — there is no workspace to unlock. R17's master clause is enforced here as well as
  // in the predicate, because this is the write.
  if (!lens?.client_workspace_id || lens.lens_type !== 'master') return 'skipped'

  const workspaceId = lens.client_workspace_id

  // CAS on the in-progress value. Two things follow from it:
  //   * R31 holds BY CONSTRUCTION — the only transition this can ever write is
  //     'onboarding' → 'onboarded'. No workspace that is already unlocked can be re-locked here.
  //   * The 12 grandfathered rows carrying `onboarded` with a NULL `onboarded_at` are left exactly
  //     as they are; a re-promotion does not rewrite their attribution.
  const { data: updated, error: updateErr } = await client
    .from('client_workspaces')
    .update({
      onboarding_status: 'onboarded',
      onboarded_at: new Date().toISOString(),
    })
    .eq('id', workspaceId)
    .eq('onboarding_status', 'onboarding')
    .select('id')

  if (updateErr) {
    await reportUnlockFailure(
      client,
      lensId,
      `workspace flip failed for ${workspaceId}: ${updateErr.message}`,
      workspaceId,
    )
    return 'failed'
  }

  // Zero rows is the ordinary already-onboarded case, not an error: the CAS simply did not match.
  return (updated ?? []).length > 0 ? 'unlocked' : 'already_unlocked'
}

async function reportUnlockFailure(
  client: SupabaseClient,
  lensId: string,
  message: string,
  workspaceId?: string,
): Promise<void> {
  // Best-effort by contract — an alert that throws would break the path it exists to observe.
  await reportOpsAlert(client, {
    kind: WORKSPACE_UNLOCK_FAILURE_KIND,
    dedupeKey: workspaceId ?? lensId,
    message: `Master Lens promoted but the workspace did not go live: ${message}`,
    context: { lensId, workspaceId, surface: 'markMasterDefinitive' },
  }).catch(() => {})
}

export async function markMasterDefinitive(
  client: SupabaseClient,
  params: {
    workspaceId: string
    lensId: string
    targetVersionId: string
    changedByUserId: string
  }
): Promise<DefinitiveResult> {
  const { data, error } = await client.rpc('promote_master_to_definitive', {
    p_lens_id: params.lensId,
    p_version_id: params.targetVersionId,
    p_user_id: params.changedByUserId,
  })

  if (error) {
    throw new Error(
      `promote_master_to_definitive failed for lens ${params.lensId} version ${params.targetVersionId}: ${error.message}`
    )
  }

  // The function RETURNS TABLE so PostgREST gives us an array — even though we
  // know it's always one row. Be defensive in case of unexpected shapes.
  const rows = Array.isArray(data) ? (data as PromoteRow[]) : [data as PromoteRow]
  const row = rows[0]
  if (!row) {
    throw new Error(
      `promote_master_to_definitive returned no row for lens ${params.lensId} version ${params.targetVersionId}`
    )
  }

  switch (row.status) {
    case 'not_found':
      return { status: 'not_found', unlock: 'not_applicable' }
    case 'stale':
      return { status: 'stale', unlock: 'not_applicable' }
    case 'no_am':
      return { status: 'no_am', unlock: 'not_applicable' }
    case 'already_definitive':
      return {
        status: 'already_definitive',
        definitiveVersionId: row.definitive_version_id ?? params.targetVersionId,
        amName: row.am_name,
        unlock: await unlockWorkspaceForPromotedLens(client, params.lensId),
      }
    case 'ok':
      return {
        status: 'ok',
        definitiveVersionId: row.definitive_version_id ?? params.targetVersionId,
        definitiveAt: row.definitive_at ?? new Date().toISOString(),
        amName: row.am_name,
        unlock: await unlockWorkspaceForPromotedLens(client, params.lensId),
      }
    default:
      throw new Error(
        `promote_master_to_definitive returned unknown status: ${String(row.status)}`
      )
  }
}
