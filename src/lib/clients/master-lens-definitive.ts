import type { SupabaseClient } from '@supabase/supabase-js'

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
    }
  | { status: 'not_found' }
  | { status: 'stale' }
  | {
      status: 'already_definitive'
      definitiveVersionId: string
      amName: string | null
    }
  // U6 (2026-05-12): the parent client_workspaces row has am_user_id IS NULL.
  // Enforced inside `promote_master_to_definitive` — the CRM cannot ship a
  // content-generation lens for a client without naming who owns it.
  | { status: 'no_am' }

/** Shape of a single row returned by the `promote_master_to_definitive` fn. */
interface PromoteRow {
  status: 'ok' | 'not_found' | 'stale' | 'already_definitive' | 'no_am'
  definitive_version_id: string | null
  definitive_at: string | null
  am_name: string | null
  previous_definitive_version_id: string | null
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
