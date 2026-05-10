/**
 * Route-boundary scaffolding for `GET/PATCH /api/clients/[workspaceId]/interview` (U6).
 *
 * GET / PATCH share the staff gate. PATCH's interesting bits (server-diff
 * on field_origin_flags, shallow JSONB merge) are exercised through the
 * helper tests in `__tests__/lib/clients/interview-persistence.test.ts`.
 *
 * AE2 verbatim — `interview_question_set` reflects the AM's edits because
 * PATCH writes the new value verbatim via updateInterview, not because we
 * merge with the original AI output.
 */
import { describe, it } from 'vitest'

describe('GET /api/clients/[workspaceId]/interview', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('404 when no interview exists for the workspace')
  it.todo('200 with the current interview row otherwise')
})

describe('PATCH /api/clients/[workspaceId]/interview', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('400 when captured_answers contains non-string values')
  it.todo('400 when field_origin_flags contains non-boolean values')
  it.todo('400 when interview_date is not an ISO timestamp or null')
  it.todo('404 when no interview exists for the workspace')
  it.todo('AE2: stored interview_question_set reflects AM edits (additions, removals, rewrites)')
  it.todo('field_origin_flags: server-diff flips flag to false when AM-supplied value differs from prior value')
  it.todo('field_origin_flags: server-diff overrides caller-supplied flags only for keys whose answer changed')
  it.todo('AE4: re-extraction from stored transcript works without re-paste (covered in U10 flow)')
})
