import type { SupabaseClient } from '@supabase/supabase-js'
import { writeAuditLog } from './audit-log'
import { renderGuidelineMarkdown } from './editorial-guideline-markdown-renderer'
import type { SectionDescriptor } from './editorial-guideline-schema'
import type { EditorialGuidelinePayload } from './editorial-guideline-types'
import type { EditorialGuidelineVersion } from '@/types/database'

/**
 * Editorial-guideline approval helper (U3).
 *
 * Single-row CAS UPDATE that flips `is_approved=true`, snapshots the
 * approver display name, persists the markdown render (consumed by the export
 * endpoint), and bumps `version` so a parallel draft edit cannot land on top
 * of the approval silently.
 *
 * Status discriminator:
 *   - `'ok'`               approval landed
 *   - `'stale'`            CAS lost — another edit bumped `version` since the
 *                          AM opened the dialog. `currentVersion` is the
 *                          parent guideline's NOW-current version_number,
 *                          which may be on a DIFFERENT row than `versionId`
 *                          if a rollback raced (C-011). `currentVersionId`
 *                          surfaces that new row so the client can navigate.
 *   - `'already_approved'` idempotent — the row is approved AND unedited since
 *                          (`version === version_at_approval`), so there is
 *                          nothing to publish. An approved row that HAS been
 *                          edited is NOT this case: it re-renders and re-stamps,
 *                          which is the only way edits reach the agent.
 *   - `'not_current'`      the target row isn't the current draft (rolled-back
 *                          or otherwise stale; protects against approving via
 *                          a hand-crafted versionId)
 *
 * Audit row written via `writeAuditLog` with `field='editorial_guideline_approved'`.
 * Best-effort — failure to write the audit row does NOT undo the approval.
 */

export type ApproveResult =
  | {
      status: 'ok'
      version: EditorialGuidelineVersion
    }
  | {
      status: 'stale'
      currentVersion: number
      /** When a rollback raced, the parent guideline's now-current row id —
       *  may differ from the versionId the approver targeted. */
      currentVersionId: string | null
    }
  | { status: 'already_approved' }
  | { status: 'not_current' }
  | { status: 'not_found' }

export interface ApproveParams {
  versionId: string
  approverUserId: string
  approverDisplayName: string
  expectedVersion: number
  sections: ReadonlyArray<SectionDescriptor>
}

export async function approveCurrentVersion(
  client: SupabaseClient,
  params: ApproveParams,
): Promise<ApproveResult> {
  const { versionId, approverUserId, approverDisplayName, expectedVersion, sections } =
    params

  // ─── Step 1: read the target row ───
  const { data: row, error: readErr } = await client
    .from('editorial_guideline_versions')
    .select(
      'id, editorial_guideline_id, version, json_payload, is_current, is_approved, version_at_approval',
    )
    .eq('id', versionId)
    .maybeSingle()

  if (readErr) {
    throw new Error(
      `Failed to read editorial_guideline_version ${versionId}: ${readErr.message}`,
    )
  }
  if (!row) {
    return { status: 'not_found' }
  }

  const current = row as {
    id: string
    editorial_guideline_id: string
    version: number
    json_payload: EditorialGuidelinePayload
    is_current: boolean
    is_approved: boolean
    version_at_approval: number | null
  }

  // ─── Re-approval must actually re-approve (R18) ───
  //
  // `already_approved` used to short-circuit on `is_approved` alone, which made re-approving an
  // EDITED guideline a silent no-op: no render, no re-stamp. That was survivable only because two
  // other writers were quietly republishing behind the gate — the saver rendered on every save, and
  // the research merge un-approved the row (demoting it to a draft, so the next Approve took the
  // fresh path). With both closed, this short-circuit was the only remaining way to publish edits,
  // and it did nothing: the agent would stay pinned to the FIRST approved text forever while the
  // "Edited since approval — re-approve to update the agent" badge stayed lit and its button did
  // nothing. Approving is the one intended way content reaches the agent, so it has to work on the
  // second press as well as the first.
  //
  // A row is a true no-op only if it is approved AND untouched since that approval — exactly the
  // condition the UI already renders (`version > version_at_approval` = edited).
  // `== null` catches undefined, not just null. Not for legacy rows — `version_at_approval` shipped
  // in this table's original CREATE and approve stamps it in the same UPDATE as `is_approved`, so no
  // approved row can have it null (prod: 0 of 3). It guards SELECT drift: if this column ever fell
  // out of the Step-1 read above, `version > undefined` is false → "unedited" → the silent no-op
  // this guard exists to prevent. Absent information means re-render — the recoverable direction.
  const approvedAtVersion = current.version_at_approval
  const editedSinceApproval = approvedAtVersion == null || current.version > approvedAtVersion
  if (current.is_approved && !editedSinceApproval) {
    return { status: 'already_approved' }
  }
  if (!current.is_current) {
    return { status: 'not_current' }
  }

  // ─── Step 2: render markdown from json_payload ───
  const rendered = renderGuidelineMarkdown(current.json_payload, sections)

  // ─── Step 3: CAS UPDATE — bump version + flip is_approved ───
  const nextVersion = expectedVersion + 1
  const nowIso = new Date().toISOString()

  const { data: updatedRows, error: updateErr } = await client
    .from('editorial_guideline_versions')
    .update({
      is_approved: true,
      approved_by: approverUserId,
      approved_at: nowIso,
      approved_by_name: approverDisplayName,
      rendered_markdown: rendered,
      // Snapshot the POST-bump version so the "Edits since approval"
      // indicator (R18) only fires once the AM makes a fresh edit after
      // approval — otherwise version > version_at_approval would be true
      // immediately on approval (the CAS step bumps version by 1).
      version_at_approval: nextVersion,
      version: nextVersion,
    })
    .eq('id', versionId)
    .eq('version', expectedVersion)
    .select('*')

  if (updateErr) {
    throw new Error(
      `Failed to CAS-approve editorial_guideline_version ${versionId}: ${updateErr.message}`,
    )
  }

  const updated = Array.isArray(updatedRows) ? updatedRows[0] : updatedRows
  if (!updated) {
    // CAS miss — disambiguate by querying the parent guideline's
    // now-current version directly. C-011: if a rollback raced, the row
    // at `versionId` may no longer be is_current=true and its `version`
    // column is technically correct for that row but misleading — the AM
    // should see the version_number of whichever row is NOW current. We
    // surface `currentVersionId` too so the client can navigate.
    const { data: reread } = await client
      .from('editorial_guideline_versions')
      .select('id, version')
      .eq('editorial_guideline_id', current.editorial_guideline_id)
      .eq('is_current', true)
      .maybeSingle()
    const rereadRow = reread as { id?: string; version?: number } | null
    return {
      status: 'stale',
      currentVersion: rereadRow?.version ?? expectedVersion,
      currentVersionId: rereadRow?.id ?? null,
    }
  }

  // ─── Step 4: write audit row (best-effort) ───
  // We need the workspace id to populate `client_workspace_id` on the audit
  // row. The version row links to a guideline; the guideline links to a
  // workspace. One small query keeps the audit row workspace-scoped.
  const { data: guideline } = await client
    .from('editorial_guidelines')
    .select('client_workspace_id')
    .eq('id', current.editorial_guideline_id)
    .maybeSingle()

  const workspaceId =
    (guideline as { client_workspace_id?: string } | null)?.client_workspace_id ?? null

  if (workspaceId) {
    // rel-009: guard the `version_number` cast. The column is NOT NULL in
    // the schema and the row was just successfully UPDATEd, so a missing /
    // non-numeric value here would be a data-integrity bug — but the cost
    // of a defensive check is zero and the cost of writing NaN into the
    // audit row would be silent corruption of compliance-grade history.
    // We fall back to the bumped `nextVersion` when the row's
    // `version_number` is missing rather than refuse the audit row.
    const updatedVersionNumber = (updated as { version_number?: unknown }).version_number
    const auditVersionNumber =
      typeof updatedVersionNumber === 'number' && Number.isFinite(updatedVersionNumber)
        ? updatedVersionNumber
        : nextVersion
    if (typeof updatedVersionNumber !== 'number' || !Number.isFinite(updatedVersionNumber)) {
      console.warn(
        '[editorial-guideline-approve] approved row missing numeric version_number — using CAS-bumped fallback',
        { versionId, fallbackVersion: nextVersion, observed: updatedVersionNumber },
      )
    }
    await writeAuditLog(client, {
      workspaceId,
      field: 'editorial_guideline_approved',
      oldValue: null,
      newValue: {
        version_id: versionId,
        version_number: auditVersionNumber,
        approved_at: nowIso,
        approved_by_name: approverDisplayName,
      },
      changedByUserId: approverUserId,
    })
  }

  return {
    status: 'ok',
    version: updated as EditorialGuidelineVersion,
  }
}
