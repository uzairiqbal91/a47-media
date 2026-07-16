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
    section_3: { fields: { 'section_3.primary_beats': { value: ['old'], marker: 'INFERRED' } } },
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

describe('saveGuidelineInPlace — render guard', () => {
  it('still persists the edit (status ok) and omits rendered_markdown when the renderer throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client, update } = buildClient()

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: { section_3: { fields: { 'section_3.primary_beats': { value: ['new'], marker: 'INFERRED' } } } },
      },
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    expect(result.status).toBe('ok')
    const updateArg = update.mock.calls[0][0] as Record<string, unknown>
    // json_payload + version still written…
    expect(updateArg.json_payload).toBeDefined()
    expect(updateArg.version).toBe(2)
    // …but rendered_markdown omitted (render failed, don't fail the save).
    expect('rendered_markdown' in updateArg).toBe(false)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
