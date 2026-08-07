/**
 * Tests for `src/lib/clients/editorial-guideline-saver.ts` (U3).
 *
 * The saver:
 *   1. Reads the current row (id + version + json_payload + is_current
 *      + is_approved + editorial_guideline_id)
 *   2. Returns `not_current` if the row was demoted by a concurrent rollback (C-002)
 *   3. Merges the patch in, transitioning the marker for every touched field.
 *      Unknown field keys are dropped with a warning (C-010); top-level keys
 *      outside the allowlist are also dropped (sec-08).
 *   4. CAS UPDATEs with `.eq('id', X).eq('version', expectedVersion).eq('is_current', true)`
 *
 * We assert:
 *   - CAS hit: status='ok', version bumped, markers transitioned
 *   - am_inline edit on an INFERRED field → 'confirmed by AM'
 *   - extractor_apply edit → normalizes to 'extractor', marker becomes
 *     'confirmed by interview'
 *   - am_inline edit on a §13 field → 'needs_tech_immutable' WITHOUT touching DB
 *   - NEEDS_TECH marker is sticky under both sources
 *   - CAS miss (version moved) → 'stale' with the actual current version
 *   - CAS miss (row demoted by rollback) → 'not_current' with the new
 *     current row's id + version (C-002)
 *   - Unknown field keys are dropped from the merge (C-010)
 *   - Top-level keys outside the allowlist are dropped (sec-08)
 *   - Not found → 'not_found'
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  saveGuidelineInPlace,
} from '@/lib/clients/editorial-guideline-saver'
import type {
  EditorialGuidelinePayload,
  EditorialGuidelineFieldValueWithMarker,
} from '@/lib/clients/editorial-guideline-types'

const VERSION_ID = '11111111-1111-1111-1111-111111111111'

beforeEach(() => {
  vi.clearAllMocks()
})

const GUIDELINE_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

/**
 * Build a Supabase mock matching the saver's call chain (C-002 variant):
 *
 *   1. .from('editorial_guideline_versions')
 *        .select('id, version, json_payload, is_current, is_approved, editorial_guideline_id')
 *        .eq('id', versionId)
 *        .maybeSingle()
 *
 *   2. (only if !is_current at step 1) .from(...)
 *        .select('id, version')
 *        .eq('editorial_guideline_id', X)
 *        .eq('is_current', true)
 *        .maybeSingle()
 *
 *   3. .from('editorial_guideline_versions')
 *        .update({...})
 *        .eq('id', versionId)
 *        .eq('version', expectedVersion)
 *        .eq('is_current', true)
 *        .select('version, json_payload')
 *
 *   4. (CAS miss path) .from(...)
 *        .select('version, is_current, editorial_guideline_id')
 *        .eq('id', X)
 *        .maybeSingle()
 *
 *   5. (CAS miss + demoted) .from(...)
 *        .select('id, version')
 *        .eq('editorial_guideline_id', X)
 *        .eq('is_current', true)
 *        .maybeSingle()
 */
function buildClient(opts: {
  currentRow: {
    id: string
    version: number
    is_current: boolean
    /** The saver renders `rendered_markdown` only for an unapproved draft — an approved row's
     *  markdown is the snapshot the agent reads and only re-approval may move it. */
    is_approved: boolean
    editorial_guideline_id: string
    json_payload: Record<string, unknown> | EditorialGuidelinePayload
  } | null
  /** What the CAS UPDATE returns. Empty array → CAS miss. */
  casReturnRows: Array<{ version: number; json_payload: EditorialGuidelinePayload }> | null
  /** Used by CAS-miss re-read: the row state AFTER another writer/rollback landed. */
  rereadAfterCas?: {
    version: number
    is_current: boolean
    editorial_guideline_id?: string
  } | null
  /** Used by the rollback recovery branch: the parent guideline's new current row. */
  parentCurrentAfterRollback?: { id: string; version: number } | null
}) {
  const readMaybeSingle = vi.fn().mockResolvedValue({
    data: opts.currentRow,
    error: null,
  })
  const readEq1 = vi.fn().mockReturnValue({ maybeSingle: readMaybeSingle })
  const readSelect = vi.fn().mockReturnValue({ eq: readEq1 })

  // CAS update select() — three eqs: id, version, is_current.
  const updateSelect = vi.fn().mockResolvedValue({
    data: opts.casReturnRows,
    error: null,
  })
  const updateEq3 = vi.fn().mockReturnValue({ select: updateSelect })
  const updateEq2 = vi.fn().mockReturnValue({ eq: updateEq3 })
  const updateEq1 = vi.fn().mockReturnValue({ eq: updateEq2 })
  const update = vi.fn().mockReturnValue({ eq: updateEq1 })

  // CAS-miss re-read (.select('version, is_current, editorial_guideline_id').eq('id', X).maybeSingle())
  const rereadAfterMaybeSingle = vi.fn().mockResolvedValue({
    data: opts.rereadAfterCas ?? null,
    error: null,
  })
  const rereadAfterEq = vi.fn().mockReturnValue({ maybeSingle: rereadAfterMaybeSingle })
  const rereadAfterSelect = vi.fn().mockReturnValue({ eq: rereadAfterEq })

  // Parent-current lookup (.select('id, version').eq('editorial_guideline_id', X).eq('is_current', true).maybeSingle())
  // — used by BOTH the up-front not_current path AND the CAS-miss + demoted recovery.
  const parentMaybeSingle = vi.fn().mockResolvedValue({
    data: opts.parentCurrentAfterRollback ?? null,
    error: null,
  })
  const parentEq2 = vi.fn().mockReturnValue({ maybeSingle: parentMaybeSingle })
  const parentEq1 = vi.fn().mockReturnValue({ eq: parentEq2 })
  const parentSelect = vi.fn().mockReturnValue({ eq: parentEq1 })

  let callIndex = 0
  const from = vi.fn().mockImplementation(() => {
    const i = callIndex++
    // The exact ordering depends on which branch the saver takes:
    //   Branch A (happy/stale): read → update → (re-read after CAS miss)
    //   Branch B (not-current upfront): read → parent-current lookup
    //
    // The select() vs update() routing on the returned object distinguishes —
    // the saver always calls `.select()` for reads and `.update()` for writes,
    // so we hand back chain objects that expose both shapes for index 0
    // (the read) and then route by index.
    if (i === 0) return { select: readSelect, update }
    if (i === 1) return { select: parentSelect, update }
    if (i === 2) return { select: rereadAfterSelect, update }
    return { select: parentSelect, update }
  })

  return {
    client: { from } as never,
    spies: {
      from,
      readSelect,
      update,
      updateSelect,
      updateEq1,
      updateEq2,
      updateEq3,
      parentSelect,
      rereadAfterSelect,
    },
  }
}

function fv(value: unknown, marker: EditorialGuidelineFieldValueWithMarker['marker']): EditorialGuidelineFieldValueWithMarker {
  return { value, marker }
}

describe('saveGuidelineInPlace', () => {
  it('returns not_found when no row matches the versionId', async () => {
    const { client } = buildClient({ currentRow: null, casReturnRows: [] })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: { transcript_draft: 'hi' },
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    expect(result).toEqual({ status: 'not_found' })
  })

  it('CAS hit on a top-level patch: bumps version and merges the field', async () => {
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 3,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [
        {
          version: 4,
          json_payload: { ...initialPayload, transcript_draft: 'hi there' } as EditorialGuidelinePayload,
        },
      ],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: { transcript_draft: 'hi there' },
      expectedVersion: 3,
      editSource: 'am_inline',
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.newVersion).toBe(4)
    }

    // Update payload should have transcript_draft + version: 4
    expect(spies.update).toHaveBeenCalledWith(
      expect.objectContaining({
        version: 4,
        json_payload: expect.objectContaining({ transcript_draft: 'hi there' }),
      }),
    )
    // CAS predicate: id, version, AND is_current=true (C-002). NOT a no-op
    // version → version, and NOT just id + version (which would silently
    // persist into a row that a concurrent rollback demoted).
    expect(spies.updateEq1).toHaveBeenCalledWith('id', VERSION_ID)
    expect(spies.updateEq2).toHaveBeenCalledWith('version', 3)
    expect(spies.updateEq3).toHaveBeenCalledWith('is_current', true)
  })

  it('marker transition under am_inline: INFERRED → confirmed by AM', async () => {
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {
        section_3: {
          fields: {
            'section_3.primary_beats': fv(['old'], 'INFERRED'),
          },
        },
      },
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: {
          section_3: {
            fields: {
              'section_3.primary_beats': fv(['new'], 'INFERRED'),
            },
          },
        },
      },
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    const updateArg = spies.update.mock.calls[0][0] as {
      json_payload: EditorialGuidelinePayload
    }
    const fieldNew = (updateArg.json_payload.sections['section_3'] as { fields: Record<string, EditorialGuidelineFieldValueWithMarker> })
      .fields['section_3.primary_beats']
    expect(fieldNew.value).toEqual(['new'])
    expect(fieldNew.marker).toBe('confirmed by AM')
  })

  it('marker transition under extractor_apply: INFERRED → confirmed by interview', async () => {
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {
        section_3: {
          fields: {
            'section_3.primary_beats': fv(['old'], 'INFERRED'),
          },
        },
      },
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: {
          section_3: {
            fields: {
              'section_3.primary_beats': fv(['from interview'], 'INFERRED'),
            },
          },
        },
      },
      expectedVersion: 1,
      editSource: 'extractor_apply',
    })

    const updateArg = spies.update.mock.calls[0][0] as {
      json_payload: EditorialGuidelinePayload
    }
    const fieldNew = (updateArg.json_payload.sections['section_3'] as { fields: Record<string, EditorialGuidelineFieldValueWithMarker> })
      .fields['section_3.primary_beats']
    expect(fieldNew.marker).toBe('confirmed by interview')
  })

  it('§13 field on am_inline source is rejected as needs_tech_immutable WITHOUT touching the DB', async () => {
    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: {},
      },
      casReturnRows: [],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: {
          section_13: {
            fields: {
              'section_13.primary_destination': fv('wordpress', 'NEEDS_TECH'),
            },
          },
        },
      },
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    expect(result).toEqual({
      status: 'needs_tech_immutable',
      fieldKey: 'section_13.primary_destination',
    })
    // Should short-circuit before any DB calls.
    expect(spies.from).not.toHaveBeenCalled()
  })

  it('§13 field on extractor_apply source is ALSO rejected — guard is source-agnostic (defense-in-depth)', async () => {
    // The extractor's per-field shape check drops NEEDS_TECH-targeted overrides
    // before the merge dialog (U4 spec), so this path should not fire in
    // practice. But a forged extractor_apply patch or a future bug in the
    // extractor pipeline must not bypass §13 stickiness at the persistence
    // boundary.
    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: {},
      },
      casReturnRows: [],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: {
          section_13: {
            fields: {
              'section_13.primary_destination': fv('wordpress', 'NEEDS_TECH'),
            },
          },
        },
      },
      expectedVersion: 1,
      editSource: 'extractor_apply',
    })

    expect(result).toEqual({
      status: 'needs_tech_immutable',
      fieldKey: 'section_13.primary_destination',
    })
    expect(spies.from).not.toHaveBeenCalled()
  })

  it('NEEDS_TECH marker is sticky under am_inline (non-§13 example would not happen in practice, but defensive)', async () => {
    // This proves the transition rule, not the §13 guard. Use a field that
    // isn't §13 but somehow has NEEDS_TECH (defensive code path).
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {
        section_3: {
          fields: {
            'section_3.primary_beats': fv(['x'], 'NEEDS_TECH'),
          },
        },
      },
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: {
          section_3: {
            fields: {
              'section_3.primary_beats': fv(['y'], 'NEEDS_TECH'),
            },
          },
        },
      },
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    const updateArg = spies.update.mock.calls[0][0] as {
      json_payload: EditorialGuidelinePayload
    }
    const fieldNew = (updateArg.json_payload.sections['section_3'] as { fields: Record<string, EditorialGuidelineFieldValueWithMarker> })
      .fields['section_3.primary_beats']
    expect(fieldNew.marker).toBe('NEEDS_TECH')
  })

  it('NEEDS_TECH marker stays sticky under extractor_apply too', async () => {
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {
        section_3: {
          fields: {
            'section_3.primary_beats': fv(['x'], 'NEEDS_TECH'),
          },
        },
      },
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: {
          section_3: {
            fields: {
              'section_3.primary_beats': fv(['y'], 'NEEDS_TECH'),
            },
          },
        },
      },
      expectedVersion: 1,
      editSource: 'extractor_apply',
    })

    const updateArg = spies.update.mock.calls[0][0] as {
      json_payload: EditorialGuidelinePayload
    }
    const fieldNew = (updateArg.json_payload.sections['section_3'] as { fields: Record<string, EditorialGuidelineFieldValueWithMarker> })
      .fields['section_3.primary_beats']
    expect(fieldNew.marker).toBe('NEEDS_TECH')
  })

  it('CAS miss (version moved) returns status=stale with the actual current version', async () => {
    // Initial read returns version=1, is_current=true; expectedVersion=1
    // matches, so the saver proceeds to CAS UPDATE. A parallel writer
    // bumped the version (still is_current=true), so the UPDATE returns
    // empty. The re-read returns version=5, is_current=true.
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [],
      rereadAfterCas: {
        version: 5,
        is_current: true,
        editorial_guideline_id: GUIDELINE_ID,
      },
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: { transcript_draft: 'hi' },
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    expect(result).toEqual({ status: 'stale', currentVersion: 5 })
  })

  it('B7 / test-005: realistic +1 race — concurrent saver landed first (expectedVersion=5, current=6)', async () => {
    // The +4 jump above is an artificial "clearly stale" scenario. The
    // realistic race in production is +1: two saves fired for the same
    // expected_version=5, the other one landed first and bumped to 6, and
    // this saver's CAS UPDATE returns 0 rows. The re-read must surface
    // currentVersion=6 (not the local stale 5) so the client can decide
    // whether to refetch or merge.
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 5,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [], // CAS miss — other saver beat us by one tick
      rereadAfterCas: {
        version: 6, // exactly +1 from our expected
        is_current: true,
        editorial_guideline_id: GUIDELINE_ID,
      },
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: { transcript_draft: 'second saver' },
      expectedVersion: 5,
      editSource: 'am_inline',
    })

    expect(result).toEqual({ status: 'stale', currentVersion: 6 })
  })

  it('returns stale early when the read shows the version already moved past expectedVersion', async () => {
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 7,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: { transcript_draft: 'hi' },
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    expect(result).toEqual({ status: 'stale', currentVersion: 7 })
  })

  // ────────────────────────────────────────────────────────────
  // C-002: not_current — concurrent rollback demoted this row
  // ────────────────────────────────────────────────────────────

  it('C-002: returns not_current when the read shows is_current=false (rollback raced before save)', async () => {
    // Setup: the AM opened the dialog when their version was current. While
    // they typed, an admin rolled back to v1 — that flipped is_current=false
    // on the AM's row and minted a new current row at v2.
    //
    // The saver must NOT persist into the demoted row. It surfaces
    // not_current + the new current row id/version so the client can
    // navigate.
    const NEW_CURRENT_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc'

    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 3,
        is_current: false, // demoted
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: {},
      },
      casReturnRows: [],
      parentCurrentAfterRollback: { id: NEW_CURRENT_ID, version: 1 },
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: { transcript_draft: 'AM edit during rollback race' },
      expectedVersion: 3,
      editSource: 'am_inline',
    })

    expect(result).toEqual({
      status: 'not_current',
      currentVersionId: NEW_CURRENT_ID,
      currentVersion: 1,
    })
    // The CAS UPDATE must NOT have fired — the saver short-circuited after
    // detecting the demotion.
    expect(spies.update).not.toHaveBeenCalled()
  })

  it('C-002: returns not_current when CAS miss recovery sees is_current=false (rollback raced mid-save)', async () => {
    // Setup: the read shows is_current=true and version matches, so the
    // saver proceeds to CAS UPDATE. Between the read and the UPDATE, a
    // rollback flips this row's is_current=false and the dm-2 UNIQUE
    // index guarantees a different row is now current. The CAS predicate
    // includes is_current=true so the UPDATE returns 0 rows. The re-read
    // surfaces is_current=false, and the saver looks up the new current
    // row.
    const NEW_CURRENT_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 3,
        is_current: true, // initially current
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [], // CAS miss — rollback raced
      rereadAfterCas: {
        version: 3,
        is_current: false, // demoted between read and update
        editorial_guideline_id: GUIDELINE_ID,
      },
      parentCurrentAfterRollback: { id: NEW_CURRENT_ID, version: 1 },
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: { transcript_draft: 'mid-save race' },
      expectedVersion: 3,
      editSource: 'am_inline',
    })

    expect(result).toEqual({
      status: 'not_current',
      currentVersionId: NEW_CURRENT_ID,
      currentVersion: 1,
    })
    // The CAS UPDATE DID fire (the race was mid-save) but missed.
    expect(spies.update).toHaveBeenCalled()
  })

  // ────────────────────────────────────────────────────────────
  // C-010: unknown field-key drop
  // ────────────────────────────────────────────────────────────

  it('C-010: drops unknown field keys from the merge with a structured warning', async () => {
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {
        section_3: {
          fields: {
            'section_3.primary_beats': fv(['old'], 'INFERRED'),
          },
        },
      },
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: {
          section_3: {
            fields: {
              // Real key — should merge.
              'section_3.primary_beats': fv(['new'], 'INFERRED'),
              // Forged key — should drop without polluting the payload.
              'section_3.totally_made_up_key': fv('garbage', 'INFERRED'),
            },
          },
          // Forged section + forged key — should also drop.
          section_99: {
            fields: {
              'section_99.bogus': fv('more garbage', 'INFERRED'),
            },
          },
        },
      },
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    // U16 (R47): the ok result names EXACTLY the dropped keys — the recognized key is saved and
    // is NOT in the list. `toEqual` (not arrayContaining) so a phantom extra entry fails too.
    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.droppedKeys).toEqual([
        { key: 'section_3.fields.section_3.totally_made_up_key', reason: 'unknown' },
        { key: 'section_99.fields.section_99.bogus', reason: 'unknown' },
      ])
    }

    // Warning fired for the dropped keys.
    expect(consoleSpy).toHaveBeenCalledWith(
      '[editorial-guideline-saver] dropping unknown field keys from patch',
      expect.objectContaining({
        droppedKeys: expect.arrayContaining([
          { key: 'section_3.fields.section_3.totally_made_up_key', reason: 'unknown' },
          { key: 'section_99.fields.section_99.bogus', reason: 'unknown' },
        ]),
      }),
    )

    // The real key merged, the forged keys did NOT.
    const updateArg = spies.update.mock.calls[0][0] as {
      json_payload: EditorialGuidelinePayload
    }
    const realField = (updateArg.json_payload.sections['section_3'] as {
      fields: Record<string, EditorialGuidelineFieldValueWithMarker>
    }).fields['section_3.primary_beats']
    expect(realField.value).toEqual(['new'])

    const forgedField = (updateArg.json_payload.sections['section_3'] as {
      fields: Record<string, EditorialGuidelineFieldValueWithMarker>
    }).fields['section_3.totally_made_up_key']
    expect(forgedField).toBeUndefined()

    // section_99 must not appear at all in the merged payload.
    expect(updateArg.json_payload.sections['section_99']).toBeUndefined()

    consoleSpy.mockRestore()
  })

  it('U16 (R47): a fully-recognized patch reports droppedKeys: [] — no phantom warnings', async () => {
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {
        section_3: {
          fields: {
            'section_3.primary_beats': fv(['old'], 'INFERRED'),
          },
        },
      },
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        transcript_draft: 'a recognized top-level key',
        sections: {
          section_3: {
            fields: {
              'section_3.primary_beats': fv(['a recognized field key'], 'INFERRED'),
            },
          },
        },
      },
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.droppedKeys).toEqual([])
    }
  })

  it('U16 finding 4: a spec-known key under the WRONG section is dropped as misplaced — no junk section, no silent merge', async () => {
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: {
          // Known key smuggled under a DIFFERENT spec-known section: previously passed the
          // global-index check, merged into section_4's fields, rendered nowhere (the renderer
          // walks the spec, which declares primary_beats under section_3), and was absent from
          // droppedKeys — persisted-but-invisible.
          section_4: {
            fields: {
              'section_3.primary_beats': fv(['smuggled'], 'INFERRED'),
            },
          },
          // Known key under a spec-UNKNOWN section: previously CREATED sections.section_77.
          section_77: {
            fields: {
              'section_9.correction_policy': fv('smuggled too', 'INFERRED'),
            },
          },
        },
      },
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.droppedKeys).toEqual([
        { key: 'section_4.fields.section_3.primary_beats', reason: 'misplaced' },
        { key: 'section_77.fields.section_9.correction_policy', reason: 'misplaced' },
      ])
    }
    // Neither value merged; no spec-unknown section created.
    const updateArg = spies.update.mock.calls[0][0] as {
      json_payload: EditorialGuidelinePayload
    }
    expect(updateArg.json_payload.sections['section_4']).toBeUndefined()
    expect(updateArg.json_payload.sections['section_77']).toBeUndefined()
  })

  it('U16 finding 6: malformed section shapes are REPORTED, not silently skipped — empty droppedKeys means everything persisted', async () => {
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: {
          // Section value is not an object at all.
          section_3: 'garbage',
          // Section object with a non-object fields value.
          section_4: { fields: 'also garbage' },
          // Section object with no fields key.
          section_9: {},
          // Well-formed sibling — must still persist.
          section_15: {
            fields: { 'section_15.red_lines': fv('still saved', 'INFERRED') },
          },
        },
      } as unknown as Partial<EditorialGuidelinePayload>,
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.droppedKeys).toEqual([
        { key: 'section_3.*', reason: 'malformed' },
        { key: 'section_4.*', reason: 'malformed' },
        { key: 'section_9.*', reason: 'malformed' },
      ])
    }
  })

  it('U16 finding 6: a sections value that is not an object reports as one malformed `sections` entry', async () => {
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      // Object.entries over a string would "walk" its characters — reported wholesale instead.
      jsonPayloadPatch: { sections: 'garbage' } as unknown as Partial<EditorialGuidelinePayload>,
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.droppedKeys).toEqual([{ key: 'sections', reason: 'malformed' }])
    }
  })

  // ────────────────────────────────────────────────────────────
  // sec-08: top-level key allowlist
  // ────────────────────────────────────────────────────────────

  it('sec-08: drops unknown top-level keys from the patch with a structured warning', async () => {
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      // The valid key passes through; the bogus keys must be dropped.
      // Cast through `unknown` to construct a deliberately forged patch —
      // the saver's allowlist defense doesn't care about the TS surface,
      // only the runtime shape.
      jsonPayloadPatch: {
        transcript_draft: 'allowed',
        evil_pollution: { lol: 'nope' },
        admin_note: 'also nope',
      } as unknown as Partial<EditorialGuidelinePayload>,
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    // U16 (R47): both forged top-level keys are reported; the allowlisted one is not.
    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.droppedKeys).toEqual([
        { key: 'evil_pollution', reason: 'unknown' },
        { key: 'admin_note', reason: 'unknown' },
      ])
    }

    // The two forged top-level keys each warn.
    expect(consoleSpy).toHaveBeenCalledWith(
      '[editorial-guideline-saver] dropping unknown top-level key from patch',
      expect.objectContaining({ key: 'evil_pollution' }),
    )
    expect(consoleSpy).toHaveBeenCalledWith(
      '[editorial-guideline-saver] dropping unknown top-level key from patch',
      expect.objectContaining({ key: 'admin_note' }),
    )

    const updateArg = spies.update.mock.calls[0][0] as {
      json_payload: Record<string, unknown>
    }
    expect(updateArg.json_payload.transcript_draft).toBe('allowed')
    expect(updateArg.json_payload.evil_pollution).toBeUndefined()
    expect(updateArg.json_payload.admin_note).toBeUndefined()

    consoleSpy.mockRestore()
  })

  // ────────────────────────────────────────────────────────────
  // B5 / sec-10: editSource: 'system' — system-triggered metadata write
  // ────────────────────────────────────────────────────────────

  it("B5 / sec-10: 'system' source patches last_extraction_at without §13 guard or marker transition", async () => {
    // The extract-from-transcript route stamps last_extraction_at after a
    // successful extractor run. Previously that used editSource: 'am_inline'
    // (an attribution lie — it's a system-triggered write, not an AM
    // action). Now it uses editSource: 'system' which:
    //   - skips the §13 guard (no section fields are touched anyway)
    //   - skips marker transitions (system writes don't claim AM or
    //     interview confirmation)
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 3,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [
        {
          version: 4,
          json_payload: {
            ...initialPayload,
            last_extraction_at: '2026-05-12T00:00:00Z',
          } as EditorialGuidelinePayload,
        },
      ],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: { last_extraction_at: '2026-05-12T00:00:00Z' },
      expectedVersion: 3,
      editSource: 'system',
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.newVersion).toBe(4)
    }
    const updateArg = spies.update.mock.calls[0][0] as {
      json_payload: { last_extraction_at: string }
    }
    expect(updateArg.json_payload.last_extraction_at).toBe(
      '2026-05-12T00:00:00Z',
    )
  })

  it("B5 / sec-10: 'system' source does NOT trip the §13 guard even when a section_13 field is patched", async () => {
    // Defensive: if a future system writer ever submits a section-field
    // patch (it never should — last_extraction_at is top-level), the §13
    // guard is intentionally bypassed for 'system'. The patch still merges
    // but markers do NOT transition. The contract is "system writes don't
    // claim AM or interview confirmation"; rejecting the patch outright
    // would be the wrong abstraction.
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {
        section_13: {
          fields: {
            'section_13.primary_destination': fv('substack', 'NEEDS_TECH'),
          },
        },
      },
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: {
          section_13: {
            fields: {
              'section_13.primary_destination': fv('wordpress', 'NEEDS_TECH'),
            },
          },
        },
      },
      expectedVersion: 1,
      editSource: 'system',
    })

    expect(result.status).toBe('ok')
    // The §13 patch was merged (no immutable guard fired) but the marker
    // stayed NEEDS_TECH — the system source must not flip a marker to
    // 'confirmed by AM' or 'confirmed by interview'.
    const updateArg = spies.update.mock.calls[0][0] as {
      json_payload: EditorialGuidelinePayload
    }
    const fieldNew = (
      updateArg.json_payload.sections['section_13'] as {
        fields: Record<string, EditorialGuidelineFieldValueWithMarker>
      }
    ).fields['section_13.primary_destination']
    expect(fieldNew.value).toBe('wordpress')
    expect(fieldNew.marker).toBe('NEEDS_TECH')
  })

  it("B5 / sec-10: 'system' source on a non-§13 INFERRED field preserves the existing marker", async () => {
    // System writes don't claim AM or interview confirmation — they preserve
    // whatever marker the field carried. Compare to:
    //   - am_inline → INFERRED → 'confirmed by AM'
    //   - extractor_apply → INFERRED → 'confirmed by interview'
    //   - system → INFERRED → INFERRED (preserved)
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {
        section_3: {
          fields: {
            'section_3.primary_beats': fv(['old'], 'INFERRED'),
          },
        },
      },
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: {
          section_3: {
            fields: {
              'section_3.primary_beats': fv(['new'], 'INFERRED'),
            },
          },
        },
      },
      expectedVersion: 1,
      editSource: 'system',
    })

    const updateArg = spies.update.mock.calls[0][0] as {
      json_payload: EditorialGuidelinePayload
    }
    const fieldNew = (
      updateArg.json_payload.sections['section_3'] as {
        fields: Record<string, EditorialGuidelineFieldValueWithMarker>
      }
    ).fields['section_3.primary_beats']
    expect(fieldNew.value).toEqual(['new'])
    // Marker preserved — NOT 'confirmed by AM' / 'confirmed by interview'.
    expect(fieldNew.marker).toBe('INFERRED')
  })

  // ────────────────────────────────────────────────────────────
  // O2: render rendered_markdown on every save
  // ────────────────────────────────────────────────────────────

  it('O2: writes a non-null rendered_markdown that reflects the merged payload', async () => {
    // The agent reads only the approved version's rendered_markdown. Keeping the render in
    // lock-step on every save means a fresh draft never ships the NULL it was inserted with,
    // and an approved-then-edited row's render never lags its content.
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {
        section_3: {
          fields: {
            'section_3.primary_beats': fv(['Old Beat'], 'INFERRED'),
          },
        },
      },
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        sections: {
          section_3: {
            fields: {
              'section_3.primary_beats': fv(['Politics', 'Economy'], 'INFERRED'),
            },
          },
        },
      },
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    const updateArg = spies.update.mock.calls[0][0] as {
      rendered_markdown?: unknown
    }
    expect(typeof updateArg.rendered_markdown).toBe('string')
    const md = updateArg.rendered_markdown as string
    expect(md.trim().length).toBeGreaterThan(0)
    // The render reflects the NEW values, not the pre-edit ones.
    expect(md).toContain('Politics')
    expect(md).toContain('Economy')
    expect(md).not.toContain('Old Beat')
  })

  it('sec-08: schema_version in the patch is recognized but dropped (read-only)', async () => {
    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client, spies } = buildClient({
      currentRow: {
        id: VERSION_ID,
        version: 1,
        is_current: true,
        // An unapproved draft — the state the saver renders on save (an approved row keeps its
        // approval snapshot; see editorial-guideline-saver-approved-snapshot.test.ts).
        is_approved: false,
        editorial_guideline_id: GUIDELINE_ID,
        json_payload: initialPayload,
      },
      casReturnRows: [{ version: 2, json_payload: initialPayload }],
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: {
        // Forge a read-only key; the saver must recognize and drop it.
        schema_version: 999,
        transcript_draft: 'allowed',
      } as unknown as Partial<EditorialGuidelinePayload>,
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    // U16 (R47): read-only drops are reported too — the caller's value was discarded either way —
    // but tagged `read_only` so the UI can decline to present a recognized echo as data loss.
    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.droppedKeys).toEqual([{ key: 'schema_version', reason: 'read_only' }])
    }

    expect(consoleSpy).toHaveBeenCalledWith(
      '[editorial-guideline-saver] dropping read-only top-level key from patch',
      expect.objectContaining({ key: 'schema_version' }),
    )

    // schema_version on the merged payload should be unchanged (carried
    // forward from the prior currentPayload, which had schema_version: 1).
    const updateArg = spies.update.mock.calls[0][0] as {
      json_payload: { schema_version: number; transcript_draft: string }
    }
    expect(updateArg.json_payload.schema_version).toBe(1)
    expect(updateArg.json_payload.transcript_draft).toBe('allowed')

    consoleSpy.mockRestore()
  })
})
