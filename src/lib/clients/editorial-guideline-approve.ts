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
 *                          AM opened the dialog
 *   - `'already_approved'` idempotent — the row was already `is_approved=true`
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
  | { status: 'stale'; currentVersion: number }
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
      'id, editorial_guideline_id, version, json_payload, is_current, is_approved',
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
  }

  if (current.is_approved) {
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
    // CAS miss — re-read to surface the actual current version.
    const { data: reread } = await client
      .from('editorial_guideline_versions')
      .select('version')
      .eq('id', versionId)
      .maybeSingle()
    return {
      status: 'stale',
      currentVersion:
        (reread as { version?: number } | null)?.version ?? expectedVersion,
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
    await writeAuditLog(client, {
      workspaceId,
      field: 'editorial_guideline_approved',
      oldValue: null,
      newValue: {
        version_id: versionId,
        version_number: (updated as { version_number: number }).version_number,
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
