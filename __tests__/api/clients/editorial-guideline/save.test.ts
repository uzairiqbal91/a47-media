/**
 * Route-boundary scaffolding for
 * `POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/save` (U5).
 *
 * Helper behaviour (CAS predicate, marker transitions, §13 immutability) is
 * covered in `__tests__/lib/clients/editorial-guideline-saver.test.ts`. The
 * route only adds auth, body validation, workspace<->guideline ownership
 * check, and discriminator-to-HTTP mapping.
 */
import { describe, it } from 'vitest'

describe('POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/save', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('403 when guideline does not belong to workspace (cross-workspace probe)')
  it.todo(
    '400 with invalid_body envelope when json_payload_patch is missing or not an object (B3 / api-007)',
  )
  it.todo(
    '400 with invalid_body envelope when expected_version is missing or not a number (B3 / api-007)',
  )
  it.todo(
    '400 with invalid_body envelope (message lists VALID_EDIT_SOURCES) when edit_source is not one of am_inline | extractor_apply',
  )
  it.todo('400 with { error: no_current_version } when guideline has no current version row')
  it.todo('400 with { error: needs_tech_immutable, field_key } when am_inline patches a §13 field')
  it.todo('404 when the saver reports not_found')
  it.todo('409 with { error: stale, current_version } on CAS miss')
  it.todo('200 with { version, json_payload } on success')
})
