import type { SupabaseClient } from '@supabase/supabase-js'
import { writeAuditLog } from './audit-log'
import type { EditorialGuidelineVersion } from '@/types/database'

/**
 * Editorial-guideline rollback helper (U3).
 *
 * Copy-forward semantics per R27: rolling back to a prior version produces a
 * NEW row with `version_number = MAX + 1`. The source row is NOT modified.
 * Approval state does NOT transfer — the new row is `is_approved=false`
 * even when the source was approved. Prior `is_current` rows are flipped to
 * `is_current=false` before the new row is inserted with `is_current=true`.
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

  // ─── Step 2: compute next version_number for this guideline ───
  const { data: maxRow, error: maxErr } = await client
    .from('editorial_guideline_versions')
    .select('version_number')
    .eq('editorial_guideline_id', guidelineId)
    .order('version_number', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (maxErr) {
    throw new Error(
      `Failed to read max version_number for guideline ${guidelineId}: ${maxErr.message}`,
    )
  }

  const nextVersionNumber =
    typeof maxRow?.version_number === 'number' ? maxRow.version_number + 1 : 1

  // ─── Step 3: mark prior current rows stale ───
  const { error: clearErr } = await client
    .from('editorial_guideline_versions')
    .update({ is_current: false })
    .eq('editorial_guideline_id', guidelineId)
    .eq('is_current', true)

  if (clearErr) {
    throw new Error(
      `Failed to clear is_current for guideline ${guidelineId}: ${clearErr.message}`,
    )
  }

  // ─── Step 4: INSERT new copy-forward row ───
  // Verbatim json_payload copy. is_approved=false per R27. version=1 (fresh
  // CAS token for the new row).
  const { data: inserted, error: insertErr } = await client
    .from('editorial_guideline_versions')
    .insert({
      editorial_guideline_id: guidelineId,
      version_number: nextVersionNumber,
      json_payload: sourceRow.json_payload,
      is_current: true,
      is_approved: false,
      version: 1,
      created_by: createdByUserId,
    })
    .select('*')
    .single()

  if (insertErr || !inserted) {
    throw new Error(
      `Failed to insert rollback editorial_guideline_version for guideline ${guidelineId}: ${
        insertErr?.message || 'unknown error'
      }`,
    )
  }

  const newRow = inserted as EditorialGuidelineVersion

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
