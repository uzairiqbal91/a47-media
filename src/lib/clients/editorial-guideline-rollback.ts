import type { SupabaseClient } from '@supabase/supabase-js'
import { writeAuditLog } from './audit-log'
import type { EditorialGuidelineVersion } from '@/types/database'

/**
 * Editorial-guideline rollback helper (U3).
 *
 * Copy-forward semantics per R27: rolling back to a prior version produces a
 * NEW row with `version_number = MAX + 1`. The source row is NOT modified.
 * Approval state does NOT transfer — the new row is `is_approved=false`
 * even when the source was approved.
 *
 * Atomic flip-and-insert (C-005): the prior-current → new-current transition
 * happens inside the Postgres function
 * `replace_current_editorial_guideline_version` so there is never a window
 * where the guideline has zero is_current rows. The previous two-statement
 * JS-side sequence (UPDATE … is_current=false; then INSERT) could leave the
 * guideline orphaned if the INSERT failed after the UPDATE committed; the
 * function wraps both in one transaction.
 *
 * Status discriminator:
 *   - `'ok'`               new copy-forward row created
 *   - `'source_not_found'` no version with `sourceVersionId` exists
 *   - `'wrong_guideline'`  source version belongs to a different guideline
 *                          (cross-workspace attack mitigation; the route
 *                          performs the same check up front)
 *
 * Audit row written via `writeAuditLog` with `field='editorial_guideline_rolled_back'`.
 */

export type RollbackResult =
  | { status: 'ok'; newVersion: EditorialGuidelineVersion }
  | { status: 'source_not_found' }
  | { status: 'wrong_guideline' }

export interface RollbackParams {
  guidelineId: string
  sourceVersionId: string
  createdByUserId: string
}

export async function rollbackToVersion(
  client: SupabaseClient,
  params: RollbackParams,
): Promise<RollbackResult> {
  const { guidelineId, sourceVersionId, createdByUserId } = params

  // ─── Step 1: load source version ───
  const { data: source, error: sourceErr } = await client
    .from('editorial_guideline_versions')
    .select('id, editorial_guideline_id, version_number, json_payload')
    .eq('id', sourceVersionId)
    .maybeSingle()

  if (sourceErr) {
    throw new Error(
      `Failed to read source editorial_guideline_version ${sourceVersionId}: ${sourceErr.message}`,
    )
  }
  if (!source) {
    return { status: 'source_not_found' }
  }

  const sourceRow = source as {
    id: string
    editorial_guideline_id: string
    version_number: number
    json_payload: Record<string, unknown>
  }

  if (sourceRow.editorial_guideline_id !== guidelineId) {
    // Cross-guideline attack — caller passed a versionId belonging to a
    // different workspace's guideline. The route also enforces this.
    return { status: 'wrong_guideline' }
  }

  // ─── Step 2: atomic flip-prior + insert new (C-005) ───
  // The Postgres function `replace_current_editorial_guideline_version` does
  // BOTH inside one transaction:
  //   - resolves next version_number under a row lock on editorial_guidelines
  //   - UPDATEs prior is_current=true rows to is_current=false
  //   - INSERTs the new row with is_current=true
  //
  // Either both happen or neither does. No zero-current window; no
  // dm-2 UNIQUE-index violation from a brief two-current state. The function
  // returns the inserted row in full.
  const { data: rpcRow, error: rpcErr } = await client.rpc(
    'replace_current_editorial_guideline_version',
    {
      p_guideline_id: guidelineId,
      p_json_payload: sourceRow.json_payload,
      p_created_by: createdByUserId,
      p_is_approved: false,
      p_version_number: null,
    },
  )

  if (rpcErr || !rpcRow) {
    throw new Error(
      `Failed to insert rollback editorial_guideline_version for guideline ${guidelineId}: ${
        rpcErr?.message || 'unknown error'
      }`,
    )
  }

  // Postgres functions returning a table row come back as either a single
  // object (PostgREST 'returning' shape) or a single-row array depending on
  // the client serialization mode. Normalize both shapes here.
  const newRow = (Array.isArray(rpcRow) ? rpcRow[0] : rpcRow) as EditorialGuidelineVersion

  // ─── Step 5: audit row (best-effort) ───
  const { data: guideline } = await client
    .from('editorial_guidelines')
    .select('client_workspace_id')
    .eq('id', guidelineId)
    .maybeSingle()

  const workspaceId =
    (guideline as { client_workspace_id?: string } | null)?.client_workspace_id ?? null

  if (workspaceId) {
    await writeAuditLog(client, {
      workspaceId,
      field: 'editorial_guideline_rolled_back',
      oldValue: {
        source_version_id: sourceRow.id,
        source_version_number: sourceRow.version_number,
      },
      newValue: {
        new_version_id: newRow.id,
        new_version_number: newRow.version_number,
      },
      changedByUserId: createdByUserId,
    })
  }

  return { status: 'ok', newVersion: newRow }
}
