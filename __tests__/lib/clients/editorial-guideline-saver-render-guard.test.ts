/**
 * Regression (code-review fix): a renderGuidelineMarkdown throw must NEVER fail a field save.
 *
 * json_payload is the source of truth; on a 1Hz autosave a render throw that propagated would
 * silently lose the human's edit. The saver now guards the render (like its insert/merge siblings)
 * and persists json_payload without a fresh rendered_markdown when rendering fails.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/clients/editorial-guideline-markdown-renderer', () => ({
  renderGuidelineMarkdown: vi.fn(() => {
    throw new Error('render boom')
  }),
}))

import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

const VERSION_ID = '11111111-1111-1111-1111-111111111111'
const GUIDELINE_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

const initialPayload: EditorialGuidelinePayload = {
  schema_version: 1,
  sections: {
    section_3: { fields: { 'section_3.banned_beats': { value: ['old'], marker: 'INFERRED' } } },
  },
  question_set: null,
  transcript_draft: null,
  last_extraction_at: null,
}

function buildClient() {
  const update = vi.fn().mockReturnValue({
    eq: () => ({ eq: () => ({ eq: () => ({ select: () => Promise.resolve({ data: [{ version: 2, json_payload: initialPayload }], error: null }) }) }) }),
  })
  const readMaybeSingle = vi.fn().mockResolvedValue({
    data: {
      id: VERSION_ID,
      version: 1,
      is_current: true,
      // An unapproved draft — the only state that renders on save. (Mirrors the real Step-1
      // SELECT, which reads this column; an approved row skips the render entirely, covered by
      // editorial-guideline-saver-approved-snapshot.test.ts.)
      is_approved: false,
      editorial_guideline_id: GUIDELINE_ID,
      json_payload: initialPayload,
    },
    error: null,
  })
  const from = vi.fn().mockReturnValue({
    select: () => ({ eq: () => ({ maybeSingle: readMaybeSingle }) }),
    update,
  })
  return { client: { from } as never, update }
}

beforeEach(() => vi.clearAllMocks())

describe('saveGuidelineInPlace — render guard is now FAIL-CLOSED (ENG-404 U9 / KTD7)', () => {
  it('REJECTS the save and writes nothing when the renderer throws', async () => {
    // The reversal, and the harder of the two choices.
    //
    // This used to warn-and-skip: persist the payload, omit the render, keep the operator's edit.
    // That was right while approval gated what the writer read — the stale render was never served.
    // Under liveness the stored render IS what the writer reads, so skipping it would leave the row
    // saved, visible in the editor, and invisible to the writer. That is the invisible-dead-edit
    // bug, rebuilt by its own fix.
    //
    // So the save is refused. The cost is real: that keystroke's edit is lost, and the operator has
    // to see it — hence a persistent inline banner naming the field, never a toast.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client, update } = buildClient()

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: { section_3: { fields: { 'section_3.banned_beats': { value: ['new'], marker: 'INFERRED' } } } },
      },
      expectedVersion: 1,
      editSource: 'am_inline',
      actor: null,
    })

    expect(result.status).toBe('render_failed')
    // NOTHING was written — not the payload, not the version. A half-written row is the one outcome
    // worse than a lost save, because the operator would have no way to tell which half landed.
    expect(update).not.toHaveBeenCalled()
    // The failing field is named, so the editor can pin the banner to it.
    // A REAL field key, deliberately: `section_3.primary_beats` (what this fixture used before) is
    // not declared in the spec, so the saver drops it as unknown and the patched-field list comes
    // back empty — the banner would have had nothing to point at, and the test would have been
    // asserting the fallback rather than the behaviour.
    expect((result as { fieldKey: string }).fieldKey).toBe('section_3.banned_beats')
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })
})
