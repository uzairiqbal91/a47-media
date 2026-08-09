/**
 * Tests for `src/lib/clients/editorial-guideline-approve.ts` (U3).
 *
 * The approve helper:
 *   1. Reads the target version row
 *   2. Returns 'already_approved' if is_approved=true
 *   3. Returns 'not_current' if is_current=false
 *   4. Renders markdown from json_payload
 *   5. CAS UPDATEs to flip is_approved + snapshot approver + version_at_approval + bump version
 *   6. Writes an audit row via writeAuditLog (best-effort)
 *
 * We assert:
 *   - happy path: ok, fields set, markdown populated, audit written
 *   - already_approved short-circuits without DB writes
 *   - not_current short-circuits without DB writes
 *   - stale: CAS UPDATE returns empty → re-read returns status='stale'
 *   - not_found when no row matches
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { approveCurrentVersion } from '@/lib/clients/editorial-guideline-approve'
import { renderGuidelineGenerationMarkdown } from '@/lib/clients/editorial-guideline-generation-view'
import type { SectionDescriptor } from '@/lib/clients/editorial-guideline-schema'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

const VERSION_ID = '11111111-1111-1111-1111-111111111111'
const GUIDELINE_ID = '22222222-2222-2222-2222-222222222222'
const WORKSPACE_ID = '33333333-3333-3333-3333-333333333333'
const APPROVER_ID = '44444444-4444-4444-4444-444444444444'

const TINY_SECTIONS: ReadonlyArray<SectionDescriptor> = [
  {
    id: 'section_demo',
    number: '1',
    title: 'Demo',
    kind: 'editable',
    fields: [{ key: 'section_demo.text', label: 'Text', control: 'single_line_text' }],
  },
]

/**
 * U16 fixture: one INJECTED section carrying both a generation-view key
 * (`section_15.red_lines`) and a sibling the view does not list. The generation snapshot must
 * keep the first and drop the second while the full snapshot keeps both — one positive and one
 * negative conjunct on the same payload, so neither assertion can pass vacuously.
 *
 * The sibling is a MADE-UP key. It used to be `section_15.things_we_never_do`, until that field
 * was restored to the agent's reading list (2026-08-10) — at which point the negative assertion
 * started failing, correctly. Every real spec field now reaches the agent, so the only way to
 * exercise the filter is to inject a field that does not exist. That is the right shape anyway:
 * this test is about the FILTER, not about which fields happen to be in the spec this week.
 */
const GEN_VIEW_SECTIONS: ReadonlyArray<SectionDescriptor> = [
  {
    id: 'section_15',
    number: '15',
    title: 'Operational rules & red lines',
    kind: 'editable',
    fields: [
      { key: 'section_15.red_lines', label: 'Red lines', control: 'free_text' },
      {
        key: 'section_15.not_in_the_generation_view',
        label: 'Not in the generation view',
        control: 'free_text',
      },
    ],
  },
]

function genViewPayload(redLines: string, neverDo: string) {
  return {
    schema_version: 1,
    sections: {
      section_15: {
        fields: {
          'section_15.red_lines': { value: redLines, marker: 'confirmed by AM' },
          'section_15.not_in_the_generation_view': { value: neverDo, marker: 'confirmed by AM' },
        },
      },
    },
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

/**
 * Build a Supabase mock matching the approve helper's call chain (C-011
 * variant). The helper issues up to five `.from(...)` calls:
 *
 *   1. .from('editorial_guideline_versions').select(...).eq('id', X).maybeSingle()    READ target
 *   2. .from('editorial_guideline_versions').update({...}).eq(...).eq(...).select('*') CAS
 *   3. (stale path) .from('editorial_guideline_versions')
 *        .select('id, version')
 *        .eq('editorial_guideline_id', X).eq('is_current', true).maybeSingle()
 *      ← C-011: the re-read queries the PARENT's current row, not the
 *        target row by id. If a rollback raced, the now-current row may be
 *        a different row entirely.
 *   4. .from('editorial_guidelines').select('client_workspace_id').eq(...).maybeSingle()
 *   5. .from('client_workspace_audit_log').insert(...)
 */
function buildClient(opts: {
  readRow: {
    id: string
    editorial_guideline_id: string
    version: number
    json_payload: unknown
    is_current: boolean
    is_approved: boolean
    /** Snapshot of `version` at the last approval. `version > version_at_approval` means the
     *  guideline was edited since — a re-approve must then re-render, not short-circuit. */
    version_at_approval?: number | null
    /** An approved+unedited row takes the repair arm whenever this differs from what the current
     *  spec renders from `json_payload` — NULL, blank, or merely stale. Fixtures for the plain
     *  already_approved no-op must therefore carry the RENDERED value, not a hand-written one. */
    rendered_generation_markdown?: string | null
  } | null
  casReturnRows: Array<Record<string, unknown>> | null
  /** Re-read result after a CAS miss. The parent guideline's now-current
   *  row id + version. Setting this drives the stale path's response shape. */
  rereadCurrent?: { id: string; version: number } | null
}) {
  // Call 1: read
  const readMaybe = vi.fn().mockResolvedValue({ data: opts.readRow, error: null })
  const readEq = vi.fn().mockReturnValue({ maybeSingle: readMaybe })
  const readSelect = vi.fn().mockReturnValue({ eq: readEq })

  // Call 2: CAS UPDATE
  const updateSelect = vi.fn().mockResolvedValue({
    data: opts.casReturnRows,
    error: null,
  })
  const updateEq2 = vi.fn().mockReturnValue({ select: updateSelect })
  const updateEq1 = vi.fn().mockReturnValue({ eq: updateEq2 })
  const update = vi.fn().mockReturnValue({ eq: updateEq1 })

  // Call 3: re-read for stale path — TWO .eq() calls now (editorial_guideline_id + is_current)
  const rereadMaybe = vi.fn().mockResolvedValue({
    data: opts.rereadCurrent ?? null,
    error: null,
  })
  const rereadEq2 = vi.fn().mockReturnValue({ maybeSingle: rereadMaybe })
  const rereadEq1 = vi.fn().mockReturnValue({ eq: rereadEq2 })
  const rereadSelect = vi.fn().mockReturnValue({ eq: rereadEq1 })

  // Call 4: workspace lookup
  const wsMaybe = vi.fn().mockResolvedValue({
    data: { client_workspace_id: WORKSPACE_ID },
    error: null,
  })
  const wsEq = vi.fn().mockReturnValue({ maybeSingle: wsMaybe })
  const wsSelect = vi.fn().mockReturnValue({ eq: wsEq })

  // Call 5: audit insert
  const auditInsert = vi.fn().mockResolvedValue({ error: null })

  let evgCallIndex = 0
  const from = vi.fn().mockImplementation((tableName: string) => {
    if (tableName === 'editorial_guideline_versions') {
      const i = evgCallIndex
      evgCallIndex++
      if (i === 0) return { select: readSelect, update }
      if (i === 1) return { select: readSelect, update }
      // Subsequent calls are the re-read path (parent-current lookup).
      return { select: rereadSelect }
    }
    if (tableName === 'editorial_guidelines') {
      return { select: wsSelect }
    }
    if (tableName === 'client_workspace_audit_log') {
      return { insert: auditInsert }
    }
    throw new Error(`unexpected from(${tableName})`)
  })

  return {
    client: { from } as never,
    spies: { from, update, auditInsert, updateEq1, updateEq2, rereadEq1, rereadEq2 },
  }
}

describe('approveCurrentVersion', () => {
  it('happy path: flips is_approved + populates approver + writes audit row', async () => {
    const updatedRow = {
      id: VERSION_ID,
      editorial_guideline_id: GUIDELINE_ID,
      version_number: 2,
      version: 6,
      is_approved: true,
      approved_by_name: 'Andre',
      approved_at: '2026-05-11T10:00:00Z',
      rendered_markdown: '## §1 Demo\n\n- **Text:** hello\n',
      version_at_approval: 5,
    }

    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 5,
        json_payload: {
          schema_version: 1,
          sections: {
            section_demo: {
              fields: {
                'section_demo.text': { value: 'hello', marker: 'INFERRED' },
              },
            },
          },
          question_set: null,
          transcript_draft: null,
          last_extraction_at: null,
        },
        is_current: true,
        is_approved: false,
      },
      casReturnRows: [updatedRow],
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 5,
      sections: TINY_SECTIONS,
    })

    expect(result.status).toBe('ok')

    // The UPDATE call should include is_approved, approved_by_name, version_at_approval, rendered_markdown.
    const updateArg = spies.update.mock.calls[0][0] as Record<string, unknown>
    expect(updateArg.is_approved).toBe(true)
    expect(updateArg.approved_by_name).toBe('Andre')
    expect(updateArg.approved_by).toBe(APPROVER_ID)
    // version_at_approval snapshots the POST-bump `version` so the R18
    // "Edits since approval" indicator stays quiet until the AM makes a
    // fresh edit. Setting it to the pre-bump value would fire the
    // indicator immediately on every approval.
    expect(updateArg.version_at_approval).toBe(6)
    expect(updateArg.version).toBe(6)
    expect(typeof updateArg.rendered_markdown).toBe('string')
    expect(updateArg.rendered_markdown).toContain('hello')
    // U16: the generation view is written in the SAME UPDATE — even here, where the fixture
    // carries none of the twelve asserted fields, the column is written (as a blank render),
    // never omitted. Omitting it would leave a pre-U16-shaped row behind a post-U16 approval.
    expect(typeof updateArg.rendered_generation_markdown).toBe('string')

    // CAS predicate.
    expect(spies.updateEq1).toHaveBeenCalledWith('id', VERSION_ID)
    expect(spies.updateEq2).toHaveBeenCalledWith('version', 5)

    // Audit row written — B7 / test-008 asserts old_value/new_value shape
    // so a future change can't silently drop the captured payload.
    expect(spies.auditInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        client_workspace_id: WORKSPACE_ID,
        field: 'editorial_guideline_approved',
        changed_by: APPROVER_ID,
      }),
    )
    const auditArg = spies.auditInsert.mock.calls[0][0] as {
      old_value: unknown
      new_value: Record<string, unknown>
    }
    // For approve, there is no prior approval state to preserve — old_value
    // is null. new_value snapshots the version row id + monotonic number +
    // approval timestamp + approver display name.
    expect(auditArg.old_value).toBeNull()
    expect(auditArg.new_value).toEqual(
      expect.objectContaining({
        version_id: VERSION_ID,
        version_number: 2,
        approved_at: expect.any(String),
        approved_by_name: 'Andre',
      }),
    )
  })

  it('returns already_approved when the row is approved AND unedited since approval', async () => {
    const payload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }
    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 5,
        // Untouched since it was approved at this exact version — nothing to publish.
        version_at_approval: 5,
        // The stored view is RENDERED, not hand-written, so this fixture states the real
        // precondition for a no-op: the snapshot already equals what today's spec produces from
        // this payload. A hand-written string here would be stale by construction and would take
        // the repair arm — which is exactly the case the next test covers.
        rendered_generation_markdown: renderGuidelineGenerationMarkdown(payload, TINY_SECTIONS),
        json_payload: payload,
        is_current: true,
        is_approved: true,
      },
      casReturnRows: [],
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 5,
      sections: TINY_SECTIONS,
    })

    expect(result).toEqual({ status: 'already_approved' })
    expect(spies.update).not.toHaveBeenCalled()
  })

  /**
   * ENG-241 regression. `GENERATION_VIEW_FIELD_KEYS` is not frozen — this ticket added §15's three
   * operational fields to it. The repair arm used to trigger on a NULL/blank view only, so every
   * workspace whose last approval post-dated U16 already had a non-empty snapshot and was skipped:
   * the agent would keep reading the old field set forever, and the one remediation operators are
   * told to run ("re-approve each client once") would silently do nothing.
   *
   * The trigger is a content comparison for exactly this reason.
   */
  it('re-renders an approved, UNEDITED row whose stored view is STALE (not just missing)', async () => {
    const payload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {
        section_15: {
          fields: {
            'section_15.things_we_always_do': { value: 'Cite every figure', marker: 'confirmed by AM' },
          },
        },
      },
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }
    const fresh = renderGuidelineGenerationMarkdown(payload, TINY_SECTIONS)
    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 5,
        version_at_approval: 5,
        // Non-empty — a real post-U16 approval — but rendered from a narrower key list.
        rendered_generation_markdown: '## §17 Competitors\n\nBernama\n',
        json_payload: payload,
        is_current: true,
        is_approved: true,
      },
      casReturnRows: [{ id: VERSION_ID }],
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 5,
      sections: TINY_SECTIONS,
    })

    expect(result).toEqual({ status: 'generation_view_backfilled' })
    // ONLY the derived column moves — no version bump, no approval-state change.
    expect(spies.update).toHaveBeenCalledWith({ rendered_generation_markdown: fresh })
  })

  /**
   * Regression (round-2 review, PR #354). Approving is the ONE way content reaches the agent —
   * `loadBrandIdentity` serves the approved row's `rendered_markdown` and nothing else may move it.
   * So re-approve has to work on the second press as well as the first.
   *
   * It didn't: `already_approved` short-circuited on `is_approved` alone, returning before the
   * render. That was survivable only while two other writers republished behind the gate (the saver
   * rendered on every save; the research merge un-approved the row so the next Approve took the
   * fresh path). With both closed, an approved-then-edited guideline could never reach the agent
   * again — the "Edited since approval — re-approve to update the agent" badge stayed lit and its
   * button did nothing.
   */
  it('re-approves an EDITED approved row: re-renders and re-stamps version_at_approval', async () => {
    // Uses TINY_SECTIONS' one declared field, so the renderer actually emits it — the point of the
    // test is that the EDITED text reaches rendered_markdown.
    const editedPayload = {
      schema_version: 1,
      sections: {
        section_demo: {
          fields: { 'section_demo.text': { value: 'Politics desk', marker: 'confirmed by AM' } },
        },
      },
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }
    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 7, // edited twice since the approval at v5
        version_at_approval: 5,
        json_payload: editedPayload,
        is_current: true,
        is_approved: true,
      },
      casReturnRows: [{ id: VERSION_ID, version: 8, version_number: 3 }],
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 7,
      sections: TINY_SECTIONS,
    })

    expect(result.status).toBe('ok')
    expect(spies.update).toHaveBeenCalled()
    const updateArg = spies.update.mock.calls[0][0] as Record<string, unknown>
    // The edited payload is rendered and published to the agent...
    expect(typeof updateArg.rendered_markdown).toBe('string')
    expect(updateArg.rendered_markdown).toContain('Politics desk')
    // ...and version_at_approval is re-stamped to the post-bump version, which is what clears the
    // "edited since approval" badge. Without this the badge stays lit after a successful re-approve.
    expect(updateArg.version_at_approval).toBe(8)
    expect(updateArg.is_approved).toBe(true)
  })

  /**
   * The narrowed `already_approved` condition has exactly ONE behavioural delta: an approved row
   * that has been edited AND demoted by a concurrent rollback used to return `already_approved`
   * (200) and now reaches the `is_current` check → `not_current` (400). That is the honest answer —
   * the row is not the current draft, so approving it must not publish — and the dialog already
   * maps `not_current` to its reload path. Pinned so the delta can't drift back unnoticed.
   */
  it('an approved+edited row that was demoted by a rollback returns not_current, not already_approved', async () => {
    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 7,
        version_at_approval: 5, // edited since approval...
        json_payload: { schema_version: 1, sections: {}, question_set: null, transcript_draft: null, last_extraction_at: null },
        is_current: false, // ...but a rollback demoted it
        is_approved: true,
      },
      casReturnRows: [],
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 7,
      sections: TINY_SECTIONS,
    })

    expect(result).toEqual({ status: 'not_current' })
    // Critically: nothing is published from a non-current row.
    expect(spies.update).not.toHaveBeenCalled()
  })

  it('treats an approved row with a null version_at_approval as edited (re-renders, converges)', async () => {
    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 5,
        version_at_approval: null, // approved before the column existed
        json_payload: { schema_version: 1, sections: {}, question_set: null, transcript_draft: null, last_extraction_at: null },
        is_current: true,
        is_approved: true,
      },
      casReturnRows: [{ id: VERSION_ID, version: 6, version_number: 2 }],
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 5,
      sections: TINY_SECTIONS,
    })

    // Absent information → re-render. Stuck-forever is the unrecoverable direction.
    expect(result.status).toBe('ok')
    expect(spies.update).toHaveBeenCalled()
  })

  it('returns not_current when the target row is not the current draft', async () => {
    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 5,
        json_payload: { schema_version: 1, sections: {}, question_set: null, transcript_draft: null, last_extraction_at: null },
        is_current: false,
        is_approved: false,
      },
      casReturnRows: [],
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 5,
      sections: TINY_SECTIONS,
    })

    expect(result).toEqual({ status: 'not_current' })
    expect(spies.update).not.toHaveBeenCalled()
  })

  it('returns not_found when no row matches the versionId', async () => {
    const { client } = buildClient({
      readRow: null,
      casReturnRows: [],
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 1,
      sections: TINY_SECTIONS,
    })

    expect(result).toEqual({ status: 'not_found' })
  })

  it('CAS miss returns stale with the parent guideline\'s now-current version + id (same-row case)', async () => {
    // Classic stale: another writer bumped this row's version but the row
    // is still is_current=true. The parent-current lookup finds the same
    // versionId with the new version number.
    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 5,
        json_payload: { schema_version: 1, sections: {}, question_set: null, transcript_draft: null, last_extraction_at: null },
        is_current: true,
        is_approved: false,
      },
      casReturnRows: [],
      rereadCurrent: { id: VERSION_ID, version: 9 },
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 5,
      sections: TINY_SECTIONS,
    })

    expect(result).toEqual({
      status: 'stale',
      currentVersion: 9,
      currentVersionId: VERSION_ID,
    })
    // Re-read uses (editorial_guideline_id, is_current=true) — NOT the
    // target row's id — so a rollback to a different row still surfaces
    // correctly. C-011.
    expect(spies.rereadEq1).toHaveBeenCalledWith(
      'editorial_guideline_id',
      GUIDELINE_ID,
    )
    expect(spies.rereadEq2).toHaveBeenCalledWith('is_current', true)
  })

  it('C-011: CAS miss after a rollback race surfaces the DIFFERENT now-current row id + version', async () => {
    // Setup: AM opened the approve dialog on versionId=V_A. While they
    // were deciding, an admin rolled back to a prior version — that minted
    // a new current row V_B with version_number reset to 1 (R27 / fresh
    // CAS token). V_A is still in the table but is_current=false now.
    //
    // The approve CAS UPDATE in this test scenario fails because the row
    // got demoted; the saver's existing `is_current` guard already
    // catches that case, but for this test we focus on the CAS-miss
    // recovery path that fires after the saver decides to proceed. The
    // re-read MUST query the parent's now-current row — looking up V_A
    // by id would return V_A's (technically still-stored) version, which
    // is misleading because V_A is no longer current.
    const NEW_CURRENT_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 5,
        json_payload: { schema_version: 1, sections: {}, question_set: null, transcript_draft: null, last_extraction_at: null },
        is_current: true,
        is_approved: false,
      },
      casReturnRows: [],
      rereadCurrent: { id: NEW_CURRENT_ID, version: 1 }, // different row entirely
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 5,
      sections: TINY_SECTIONS,
    })

    expect(result).toEqual({
      status: 'stale',
      currentVersion: 1, // the new row's version_number, not V_A's stale 5
      currentVersionId: NEW_CURRENT_ID,
    })
    // Defensive: confirm the re-read uses the parent-guideline-id predicate
    // rather than looking up by versionId.
    expect(spies.rereadEq1).toHaveBeenCalledWith(
      'editorial_guideline_id',
      GUIDELINE_ID,
    )
  })

  // ────────────────────────────────────────────────────────────
  // U16 (ENG-258 · R46/KTD19): approval writes BOTH snapshots
  // ────────────────────────────────────────────────────────────

  it('U16: approve writes BOTH snapshots in one UPDATE — the generation view keeps the asserted rule and drops the non-view sibling', async () => {
    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 5,
        json_payload: genViewPayload(
          'Never identify minors',
          'NEVER_DO_SENTINEL_clickbait_headlines',
        ),
        is_current: true,
        is_approved: false,
      },
      casReturnRows: [{ id: VERSION_ID, version: 6, version_number: 2 }],
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 5,
      sections: GEN_VIEW_SECTIONS,
    })

    expect(result.status).toBe('ok')
    const updateArg = spies.update.mock.calls[0][0] as Record<string, unknown>

    // Full snapshot: both fields.
    expect(updateArg.rendered_markdown).toContain('Never identify minors')
    expect(updateArg.rendered_markdown).toContain('NEVER_DO_SENTINEL_clickbait_headlines')

    // Generation snapshot: ONLY the asserted rule. The sibling's presence in the full render
    // above is this conjunct's negative fixture — the payload demonstrably renders it, so its
    // absence here is the filter working, not an empty fixture.
    expect(typeof updateArg.rendered_generation_markdown).toBe('string')
    expect(updateArg.rendered_generation_markdown).toContain('Never identify minors')
    expect(updateArg.rendered_generation_markdown).not.toContain(
      'NEVER_DO_SENTINEL_clickbait_headlines',
    )
  })

  it('U16: re-approving an EDITED approved row re-renders BOTH snapshots from the edited payload', async () => {
    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 7, // edited since the approval at v5...
        version_at_approval: 5,
        json_payload: genViewPayload(
          'EDITED_RED_LINE_no_unnamed_single_sourcing',
          'EDITED_NEVER_DO_sentinel',
        ),
        is_current: true,
        is_approved: true, // ...on a row that is already approved
      },
      casReturnRows: [{ id: VERSION_ID, version: 8, version_number: 3 }],
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 7,
      sections: GEN_VIEW_SECTIONS,
    })

    expect(result.status).toBe('ok')
    const updateArg = spies.update.mock.calls[0][0] as Record<string, unknown>
    // The EDITED text reaches both snapshots — a re-approve that refreshed only the full render
    // would pin the agent to the pre-edit generation view forever.
    expect(updateArg.rendered_markdown).toContain('EDITED_RED_LINE_no_unnamed_single_sourcing')
    expect(updateArg.rendered_generation_markdown).toContain(
      'EDITED_RED_LINE_no_unnamed_single_sourcing',
    )
    expect(updateArg.rendered_generation_markdown).not.toContain('EDITED_NEVER_DO_sentinel')
    expect(updateArg.version_at_approval).toBe(8)
  })

  // ────────────────────────────────────────────────────────────
  // U16 repair arm: re-approving a pre-U16 approval backfills the view
  // ────────────────────────────────────────────────────────────

  it('U16 repair arm: re-approving an approved+unedited row with a NULL view writes ONLY the generation view (no bump, no re-stamp)', async () => {
    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 5,
        version_at_approval: 5, // unedited — the byte-identity precondition
        rendered_generation_markdown: null, // pre-U16 approval
        json_payload: genViewPayload('Never identify minors', 'NEVER_DO_SENTINEL'),
        is_current: true,
        is_approved: true,
      },
      casReturnRows: [{ id: VERSION_ID }],
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 5,
      sections: GEN_VIEW_SECTIONS,
    })

    expect(result).toEqual({ status: 'generation_view_backfilled' })
    expect(spies.update).toHaveBeenCalledTimes(1)
    const updateArg = spies.update.mock.calls[0][0] as Record<string, unknown>
    // ONLY the one column moves. A version bump, an approval re-stamp, or a rendered_markdown
    // touch here would turn a derived-column repair into a fresh publish.
    expect(Object.keys(updateArg)).toEqual(['rendered_generation_markdown'])
    expect(updateArg.rendered_generation_markdown).toContain('Never identify minors')
    expect(updateArg.rendered_generation_markdown).not.toContain('NEVER_DO_SENTINEL')
    // CAS pinned to the row's CURRENT version (no bump).
    expect(spies.updateEq1).toHaveBeenCalledWith('id', VERSION_ID)
    expect(spies.updateEq2).toHaveBeenCalledWith('version', 5)
    // No audit row — the approval it derives from was already recorded.
    expect(spies.auditInsert).not.toHaveBeenCalled()
  })

  it('U16 repair arm: a BLANK (non-null) view also backfills — blank was never a rendered twelve', async () => {
    const { client, spies } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 5,
        version_at_approval: 5,
        rendered_generation_markdown: '\n',
        json_payload: genViewPayload('Never identify minors', 'NEVER_DO_SENTINEL'),
        is_current: true,
        is_approved: true,
      },
      casReturnRows: [{ id: VERSION_ID }],
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 5,
      sections: GEN_VIEW_SECTIONS,
    })

    expect(result).toEqual({ status: 'generation_view_backfilled' })
    expect(spies.update).toHaveBeenCalledTimes(1)
  })

  it('U16 repair arm: a CAS miss on the backfill falls back to the honest already_approved answer', async () => {
    const { client } = buildClient({
      readRow: {
        id: VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version: 5,
        version_at_approval: 5,
        rendered_generation_markdown: null,
        json_payload: genViewPayload('Never identify minors', 'NEVER_DO_SENTINEL'),
        is_current: true,
        is_approved: true,
      },
      casReturnRows: [], // a concurrent edit moved `version` between the read and the write
    })

    const result = await approveCurrentVersion(client, {
      versionId: VERSION_ID,
      approverUserId: APPROVER_ID,
      approverDisplayName: 'Andre',
      expectedVersion: 5,
      sections: GEN_VIEW_SECTIONS,
    })

    // The fresh-edit path renders both snapshots on the NEXT approve, so plain idempotence is
    // the truthful answer here — never a claimed backfill that did not land.
    expect(result).toEqual({ status: 'already_approved' })
  })
})
