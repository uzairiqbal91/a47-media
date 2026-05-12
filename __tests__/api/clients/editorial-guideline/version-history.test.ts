/**
 * Route-boundary scaffolding for `GET /api/clients/[workspaceId]/editorial-guideline-versions` (U5).
 *
 * Helper behaviour (creator-name batch resolution, sorting) is covered in
 * `__tests__/lib/clients/editorial-guideline-persistence.test.ts`.
 */
import { describe, it } from 'vitest'

describe('GET /api/clients/[workspaceId]/editorial-guideline-versions', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('200 with { versions: [] } when no parent guideline row exists yet')
  it.todo('200 with versions sorted version_number DESC and creator names resolved')
  it.todo(
    '200 response entries do NOT include raw `created_by` UUIDs — only `created_by_name` (B3 / api-004)',
  )
  it.todo('500 with detail on unexpected DB error')
})
