/**
 * Route-boundary scaffolding for
 * `POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/generate-questions` (U5).
 *
 * Helper behaviour (6-block scaffold, NEEDS_INTERVIEW / INFERRED_NEEDS_VALIDATION
 * targeting, parse cleanup) is covered in
 * `__tests__/lib/clients/editorial-guideline-question-generator.test.ts`.
 */
import { describe, it, expect } from 'vitest'

describe('POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/generate-questions', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('403 when guideline does not belong to workspace')
  it.todo('400 when expected_version is missing or not a number')
  it.todo('400 with { error: no_current_version } when guideline has no current version')
  it.todo('400 with { error: no_definitive_master_lens } when workspace.lens_id is null')
  it.todo('500 on Question Generator ai_error')
  it.todo('500 on Question Generator parse_error')
  it.todo('200 with { question_set, version } on success; version_number unchanged (F2 in-place patch)')
  it.todo('409 with { error: stale, current_version } when CAS save fails')

  it('exports maxDuration = 180 for the Question Generator call', async () => {
    const mod = await import(
      '@/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/generate-questions/route'
    )
    expect(mod.maxDuration).toBe(180)
  })
})
