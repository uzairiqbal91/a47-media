/**
 * Route-boundary scaffolding for `POST /api/clients/[workspaceId]/interview/generate-qa-lens` (U6).
 *
 * Helper behaviour is covered in
 * `__tests__/lib/clients/qa-lens-generator.test.ts`.
 */
import { describe, it } from 'vitest'

describe('POST /api/clients/[workspaceId]/interview/generate-qa-lens', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('400 when no interview row in progress')
  it.todo('400 when captured_answers missing any of the 6 sections')
  it.todo('500 on AI error')
  it.todo(
    '422 with validation_error envelope when AI markdown lacks required sections (B3 / api-010)',
  )
  it.todo(
    '201 with lens_id + version_id + version_number + json_payload on success (B3 / api-002)',
  )
})
