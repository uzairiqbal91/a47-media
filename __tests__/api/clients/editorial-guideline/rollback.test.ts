/**
 * Route-boundary scaffolding for
 * `POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/rollback` (U5).
 *
 * Helper behaviour (copy-forward semantics — new version_number = MAX + 1,
 * is_approved=false even when source was approved, source row untouched)
 * is covered in `__tests__/lib/clients/editorial-guideline-rollback.test.ts`.
 */
import { describe, it } from 'vitest'

describe('POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/rollback', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('403 when guideline does not belong to workspace')
  it.todo('403 when source_version_id belongs to a different workspace (cross-workspace probe)')
  it.todo(
    '400 with invalid_body envelope when source_version_id is missing or not a uuid (B3 / api-007)',
  )
  it.todo(
    '403 (same envelope) when source_version_id does not exist at all (B3 / api-005 — collapsed from 404 to prevent probe distinguishing "exists elsewhere" vs "doesn\'t exist")',
  )
  it.todo('201 with the new version row on success (version_number = MAX + 1, is_approved=false)')
  it.todo('R27: rolling back from an Approved source produces a new draft (is_approved=false)')
  it.todo('writes a client_workspace_audit_log row with field=editorial_guideline_rolled_back on success')
})
