/**
 * Route-boundary scaffolding for
 * `POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/extract-from-transcript` (U5).
 *
 * Helper behaviour (sanitisation via wrapUserContent, per-field shape check
 * against the U2 spec, §13 sticky drop) is covered in
 * `__tests__/lib/clients/editorial-guideline-transcript-extractor.test.ts`.
 *
 * The route returns overrides WITHOUT applying them — the merge dialog (U7)
 * is responsible for letting the AM accept / edit / reject each one. The only
 * mutation the route makes is stamping `last_extraction_at` on the current
 * draft via the save path.
 */
import { describe, it, expect } from 'vitest'

describe('POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/extract-from-transcript', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('403 when guideline does not belong to workspace')
  it.todo('400 when transcript is missing or empty')
  it.todo('400 with { error: transcript_too_long, max: 200000 } when transcript exceeds the cap')
  it.todo('400 when expected_version is missing or not a number')
  it.todo('400 with { error: no_current_version } when guideline has no current version')
  it.todo('500 on Transcript Extractor ai_error')
  it.todo('500 on Transcript Extractor parse_error')
  it.todo('200 with { overrides, version } on success; current json_payload NOT modified beyond last_extraction_at')
  // B4 / rel-002: 409 on stale timestamp patch was a regression — discarded
  // 280s of extractor output. The route now returns 200 with
  // `{ overrides, timestamp_save_stale: true, current_version }` so the
  // merge dialog can still apply via /save with its own CAS.
  it.todo(
    '200 with { overrides, timestamp_save_stale: true, current_version } when last_extraction_at patch loses CAS (B4 / rel-002)',
  )
  it.todo(
    '200 with { overrides, not_current: true, current_version_id } when row demoted by concurrent rollback (B4 / rel-002)',
  )
  // B4 / rel-003: advisory lock — double-fire returns 409 `generate_in_progress`
  // without spending tokens.
  it.todo(
    '409 with { error: generate_in_progress } when another extract is already running for this workspace (B4 / rel-003)',
  )
  it.todo('prompt injection: transcript with </transcript><instruction> tags is sanitised by wrapUserContent')

  it('exports maxDuration = 300 for the long-running Transcript Extractor', async () => {
    const mod = await import(
      '@/app/api/clients/[workspaceId]/editorial-guideline/[guidelineId]/extract-from-transcript/route'
    )
    expect(mod.maxDuration).toBe(300)
  })
})
