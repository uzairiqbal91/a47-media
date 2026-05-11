/**
 * Route-boundary scaffolding for `GET /api/clients/[workspaceId]/editorial-guideline` (U5).
 *
 * The export endpoint is a thin wrapper around
 * `getCurrentApprovedVersion`, whose semantics (current + approved fast path,
 * most-recent-approved fallback for the R20 rolled-back-from-approved case)
 * are covered in `__tests__/lib/clients/editorial-guideline-persistence.test.ts`.
 *
 * Auth model: staff-only for v1. Service-to-service auth is deferred to the
 * downstream agent newsroom plan per the comment at the top of the route file.
 */
import { describe, it } from 'vitest'

describe('GET /api/clients/[workspaceId]/editorial-guideline', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('404 with { error: no_approved_version } when no Approved version exists')
  it.todo('200 with { structured_json, rendered_markdown, approved_at, approved_by_name, version_number, schema_version: 1 } on success')
  it.todo('R20 fallback: returns most recent Approved when current version is post-Approved but not yet re-Approved')
})
