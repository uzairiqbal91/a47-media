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
 *   `skipped`          — the lens exists but is not a workspace-scoped master lens (a legacy
 *                        operator lens). There is nothing to unlock, so this is not a failure.
 *   `failed`           — the unlock could not be completed: the lens read errored, the lens row was
 *                        not visible at all, or the flip itself errored. An ops alert has been
 *                        raised in every case.
 *
 * `already_unlocked` is inferred from a zero-row CAS. Today the only other way to match zero rows is
 * an absent workspace row, which `lenses_client_workspace_id_fkey` rules out, or a third status
 * value, which the two-value CHECK rules out. Both of those guarantees live in the schema, not here
 * — if either is relaxed, this inference has to be replaced with a read-back of the status.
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

/**
 * Promotion alone — the voice guide is settled; the workspace's liveness is untouched.
 *
 * ENG-477 split this out of {@link DefinitiveResult}. See {@link promoteMasterLens}.
 */
export type PromotionResult =
  | {
      status: 'ok'
      definitiveVersionId: string
      definitiveAt: string
      amName: string | null
    }
  | { status: 'not_found' }
  | { status: 'stale' }
  | { status: 'already_definitive'; definitiveVersionId: string; amName: string | null }
  // U6 (2026-05-12): the parent client_workspaces row has am_user_id IS NULL.
  // Enforced inside `promote_master_to_definitive` — the CRM cannot ship a
  // content-generation lens for a client without naming who owns it.
  | { status: 'no_am' }

/** Promotion, plus what the go-live attempt that follows it did. */
export type DefinitiveResult = PromotionResult & { unlock: UnlockOutcome }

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
 * This is also why the write does NOT call `workspaceHasDefinitiveMasterLens`: that predicate takes
 * a workspaceId and answers a boolean, and the write's problem is the inverse — derive the
 * workspace FROM the lens. R17's scoping clauses (master lens, workspace-scoped, not archived) are
 * therefore re-derived inline below, and a change to the shared predicate's scoping must sweep this
 * read too.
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
  changedByUserId: string,
): Promise<UnlockOutcome> {
  const { data: lensRow, error: lensErr } = await client
    .from('lenses')
    .select('client_workspace_id, lens_type')
    .eq('id', lensId)
    // Project-wide lens convention (CLAUDE.md). An archived lens must not take a workspace live.
    .is('archived_at', null)
    .maybeSingle()

  if (lensErr) {
    await reportUnlockFailure(client, lensId, `lens lookup failed: ${lensErr.message}`)
    return 'failed'
  }

  const lens = lensRow as { client_workspace_id?: string | null; lens_type?: string | null } | null

  // NO ROW is not the same fact as "this lens has no workspace". The RPC above just promoted a
  // version of this lens, so the lens exists — a null row here means the read could not see it
  // (archived mid-flight, or an RLS-scoped client), which is a failure to ask, not an answer.
  // Collapsing it into `skipped` would report a workspace that never unlocked as a benign no-op.
  if (!lens) {
    await reportUnlockFailure(
      client,
      lensId,
      'lens row not visible after a successful promotion (archived, or hidden from this client)',
    )
    return 'failed'
  }

  // A legacy operator lens (no workspace) or a non-master lens promotes without unlocking anything.
  // Not a failure — there is no workspace to unlock. R17's master clause is enforced here as well as
  // in the predicate, because this is the write.
  if (!lens.client_workspace_id || lens.lens_type !== 'master') return 'skipped'

  const workspaceId = lens.client_workspace_id

  // CAS on the in-progress value. Two things follow from it:
  //   * R31 holds BY CONSTRUCTION — the only transition this can ever write is
  //     'onboarding' → 'onboarded'. No workspace that is already unlocked can be re-locked here.
  //   * The 12 grandfathered rows carrying `onboarded` with a NULL `onboarded_at` are left exactly
  //     as they are; a re-promotion does not rewrite their attribution.
  //
  // `onboarded_by` records WHO took the workspace live. The deleted approve-route helper stamped the
  // approver; dropping it here would have made the column permanently NULL for every future client,
  // silently retiring the attribution it exists to carry. The CAS keeps the stamp truthful — it is
  // written only on the one call that actually performs the transition.
  const { data: updated, error: updateErr } = await client
    .from('client_workspaces')
    .update({
      onboarding_status: 'onboarded',
      onboarded_at: new Date().toISOString(),
      onboarded_by: changedByUserId,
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

export interface PromoteParams {
  workspaceId: string
  lensId: string
  targetVersionId: string
  changedByUserId: string
}

/**
 * Promote a Master House Lens version to Definitive, and do NOTHING else.
 *
 * ─── Why this exists separately from {@link markMasterDefinitive} ───
 *
 * ENG-477, fourth run-through. Andre: *"Where in the house lens screen do we mark the house lens as
 * definitive? For me, something would become definitive once it passes the lens review."*
 *
 * He is right, and the two acts had been fused. "Definitive" means *this is the settled voice, the
 * writer may work from it*. "Live" means *this workspace may be driven at all* — the O6 gate. They
 * had one caller because, before the seven-screen flow, they happened to occur at the same moment:
 * the receipt promoted the lens and took the client live in one click.
 *
 * The onboarding flow now separates them by three screens. The voice guide is settled when the
 * operator leaves screen 4 — the review is cleared, or there was nothing to review — and the client
 * goes live on screen 7, with the button that writes their first article. Between those two the
 * guide is definitive and the workspace is still locked, which is exactly the state the guideline
 * and verdict screens are built to work in.
 *
 * ⚠ Going live is the irreversible half. It opens the O6 gate: agent turns, generation, publishing
 * and automation all become possible for this client. That is why the split is a SEPARATE FUNCTION
 * rather than a boolean on this one — a flag defaulting either way makes a caller that forgot it
 * indistinguishable from one that decided, and the direction it would fail in is "took a client
 * live by accident". Reach for `markMasterDefinitive` only where going live is the intent.
 */
export async function promoteMasterLens(
  client: SupabaseClient,
  params: PromoteParams,
): Promise<PromotionResult> {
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
      return { status: 'not_found' }
    case 'stale':
      return { status: 'stale' }
    case 'no_am':
      return { status: 'no_am' }
    case 'already_definitive':
      return {
        status: 'already_definitive',
        definitiveVersionId: row.definitive_version_id ?? params.targetVersionId,
        amName: row.am_name,
      }
    case 'ok':
      return {
        status: 'ok',
        definitiveVersionId: row.definitive_version_id ?? params.targetVersionId,
        definitiveAt: row.definitive_at ?? new Date().toISOString(),
        amName: row.am_name,
      }
    default:
      throw new Error(
        `promote_master_to_definitive returned unknown status: ${String(row.status)}`
      )
  }
}

/**
 * Promote the lens AND take its workspace live.
 *
 * The composition of {@link promoteMasterLens} and the go-live flip. Unchanged in behaviour: the
 * unlock fires on `ok` and on `already_definitive` (see `unlockWorkspaceForPromotedLens` for why
 * both), and answers `not_applicable` on every status that did not reach a promoted state.
 */
export async function markMasterDefinitive(
  client: SupabaseClient,
  params: PromoteParams,
): Promise<DefinitiveResult> {
  const promotion = await promoteMasterLens(client, params)

  if (promotion.status !== 'ok' && promotion.status !== 'already_definitive') {
    return { ...promotion, unlock: 'not_applicable' }
  }

  return {
    ...promotion,
    unlock: await unlockWorkspaceForPromotedLens(client, params.lensId, params.changedByUserId),
  }
}
