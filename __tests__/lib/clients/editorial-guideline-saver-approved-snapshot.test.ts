/**
 * Regression (code review, PR #354): editing an APPROVED guideline must NOT change what the agent
 * reads.
 *
 * `rendered_markdown` on an approved row IS the approval-time snapshot — `loadBrandIdentity`
 * filters `is_approved = true` and serves this column verbatim to the agent's system prompt. O2
 * added a render-on-every-save so a fresh DRAFT never ships the NULL that kept the agent from ever
 * reading a guideline; but written unconditionally it also republished half-typed text to a live
 * client's agent on a 1Hz autosave, while `is_approved` still read true. Approval stopped being the
 * gate on what the agent reads, and the UI's "Edited since approval — re-approve to update the
 * agent" indicator became a lie.
 *
 * The invariant, both halves asserted below: the render mirrors the DRAFT, never the APPROVED
 * snapshot. Only `approveCurrentVersion` may move an approved row's markdown.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/clients/editorial-guideline-markdown-renderer', () => ({
  renderGuidelineMarkdown: vi.fn(() => '# freshly rendered'),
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

/** @param isApproved the state of the row the saver reads back in Step 1. */
function buildClient(isApproved: boolean) {
  const update = vi.fn().mockReturnValue({
    eq: () => ({
      eq: () => ({
        eq: () => ({
          select: () =>
            Promise.resolve({ data: [{ version: 2, json_payload: initialPayload }], error: null }),
        }),
      }),
    }),
  })
  const readMaybeSingle = vi.fn().mockResolvedValue({
    data: {
      id: VERSION_ID,
      version: 1,
      is_current: true,
      is_approved: isApproved,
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

const patch = {
  sections: {
    section_3: { fields: { 'section_3.primary_beats': { value: ['new'], marker: 'INFERRED' } } },
  },
} as Partial<EditorialGuidelinePayload>

beforeEach(() => vi.clearAllMocks())

describe('saveGuidelineInPlace — the approved snapshot is not editable in place', () => {
  it('does NOT write rendered_markdown when the row is approved (the agent keeps the approved text)', async () => {
    const { client, update } = buildClient(true)

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: patch,
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    expect(result.status).toBe('ok')
    const updateArg = update.mock.calls[0][0] as Record<string, unknown>
    // The edit itself still lands...
    expect(updateArg.json_payload).toBeDefined()
    // ...and version bumps past version_at_approval, which is what lights the UI's
    // "Edited since approval — re-approve to update the agent" indicator.
    expect(updateArg.version).toBe(2)
    // ...but the agent-visible snapshot is untouched. This is the whole finding.
    expect('rendered_markdown' in updateArg).toBe(false)
  })

  it('DOES write rendered_markdown when the row is an unapproved draft (O2: never ship a NULL render)', async () => {
    const { client, update } = buildClient(false)

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: patch,
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    expect(result.status).toBe('ok')
    const updateArg = update.mock.calls[0][0] as Record<string, unknown>
    expect(updateArg.rendered_markdown).toBe('# freshly rendered')
  })

  it('never lets a save flip is_approved — only approve/research own that column', async () => {
    const { client, update } = buildClient(true)

    await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: patch,
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    const updateArg = update.mock.calls[0][0] as Record<string, unknown>
    expect('is_approved' in updateArg).toBe(false)
  })
})
