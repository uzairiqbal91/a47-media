/**
 * Route-boundary scaffolding for
 * `POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/approve` (U5).
 *
 * Helper behaviour (CAS, markdown render, audit row write, idempotent
 * already_approved branch) is covered in
 * `__tests__/lib/clients/editorial-guideline-approve.test.ts`.
 *
 * The route is idempotent: already_approved → 200 (NOT 409), so callers that
 * retry on flaky networks get the same response shape twice.
 */
import { describe, it } from 'vitest'

describe('POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/approve', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('403 when guideline does not belong to workspace')
  it.todo(
    '403 (same envelope) when target version_id belongs to a different guideline (B3 / api-005 — no probe leak)',
  )
  it.todo(
    '403 (same envelope) when target version_id does not exist at all (B3 / api-005 — collapsed from 404)',
  )
  it.todo(
    '400 with invalid_body envelope when expected_version is missing or not a number (B3 / api-007)',
  )
  it.todo(
    '400 with invalid_body envelope when version_id is missing or not a uuid (B3 / api-007)',
  )
  it.todo('400 with { error: not_current } when target version is not the current draft')
  it.todo('409 with { error: stale, current_version, current_version_id } on CAS miss (C-011)')
  it.todo(
    '200 with { status: ok, ... } and rendered_markdown populated on success (HTTP status is the primary discriminator; body status token is informational — B3 / api-008)',
  )
  it.todo('200 with { status: already_approved, ... } on idempotent re-call')
  it.todo('AE5 soft gate: approval succeeds with unresolved NEEDS_INTERVIEW markers')
  it.todo('AE8/R23: approval succeeds with NEEDS_TECH markers on §13 fields')
  it.todo('writes a client_workspace_audit_log row with field=editorial_guideline_approved on success')
})
