/**
 * Tests for `src/lib/clients/editorial-guideline-saver.ts` (U3).
 *
 * The saver:
 *   1. Reads the current row (id + version + json_payload)
 *   2. Merges the patch in, transitioning the marker for every touched field
 *   3. CAS UPDATEs with `.eq('id', X).eq('version', expectedVersion)`
 *
 * We assert:
 *   - CAS hit: status='ok', version bumped, markers transitioned
 *   - am_inline edit on an INFERRED field → 'confirmed by AM'
 *   - extractor_apply edit → normalizes to 'extractor', marker becomes
 *     'confirmed by interview'
 *   - am_inline edit on a §13 field → 'needs_tech_immutable' WITHOUT touching DB
 *   - NEEDS_TECH marker is sticky under both sources
 *   - CAS miss → 'stale' with the actual current version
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

/**
 * Build a Supabase mock matching the saver's two-call chain:
 *
 *   1. .from('editorial_guideline_versions')
 *        .select('id, version, json_payload')
 *        .eq('id', versionId)
 *        .maybeSingle()
 *
 *   2. .from('editorial_guideline_versions')
 *        .update({...})
 *        .eq('id', versionId)
 *        .eq('version', expectedVersion)
 *        .select('version, json_payload')
 *
 *   3. (CAS miss path only) .from(...).select('version').eq('id', X).maybeSingle()
 */
function buildClient(opts: {
  currentRow: {
    id: string
    version: number
    json_payload: Record<string, unknown> | EditorialGuidelinePayload
  } | null
  /** What the CAS UPDATE returns. `null` array → CAS miss. */
  casReturnRows: Array<{ version: number; json_payload: EditorialGuidelinePayload }> | null
  /** Used by the CAS-miss re-read path. */
  rereadVersion?: number
}) {
  const readMaybeSingle = vi.fn().mockResolvedValue({
    data: opts.currentRow,
    error: null,
  })
  const readEq1 = vi.fn().mockReturnValue({ maybeSingle: readMaybeSingle })
  const readSelect = vi.fn().mockReturnValue({ eq: readEq1 })

  // CAS update select() returns rows.
  const updateSelect = vi.fn().mockResolvedValue({
    data: opts.casReturnRows,
    error: null,
  })
  const updateEq2 = vi.fn().mockReturnValue({ select: updateSelect })
  const updateEq1 = vi.fn().mockReturnValue({ eq: updateEq2 })
  const update = vi.fn().mockReturnValue({ eq: updateEq1 })

  // CAS-miss re-read.
  const rereadMaybeSingle = vi.fn().mockResolvedValue({
    data: opts.rereadVersion ? { version: opts.rereadVersion } : null,
    error: null,
  })
  const rereadEq = vi.fn().mockReturnValue({ maybeSingle: rereadMaybeSingle })
  const rereadSelect = vi.fn().mockReturnValue({ eq: rereadEq })

  // Each `.from(...)` call returns a fresh chain object. Saver calls
  // `.from()` up to three times (read, CAS update, CAS-miss re-read).
  const fromCalls: Array<{ select: typeof readSelect; update: typeof update }> = []
  const from = vi.fn().mockImplementation(() => {
    const callIndex = fromCalls.length
    fromCalls.push({ select: readSelect, update })
    if (callIndex === 0) {
      // First call: read path
      return { select: readSelect, update }
    }
    if (callIndex === 1) {
      // Second call: CAS update
      return { select: readSelect, update }
    }
    // Third call: re-read after CAS miss
    return { select: rereadSelect, update }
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
      currentRow: { id: VERSION_ID, version: 3, json_payload: initialPayload },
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
    // CAS predicate: id then version (expectedVersion). NOT a no-op
    // version → version.
    expect(spies.updateEq1).toHaveBeenCalledWith('id', VERSION_ID)
    expect(spies.updateEq2).toHaveBeenCalledWith('version', 3)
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
      currentRow: { id: VERSION_ID, version: 1, json_payload: initialPayload },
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
      currentRow: { id: VERSION_ID, version: 1, json_payload: initialPayload },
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
      currentRow: { id: VERSION_ID, version: 1, json_payload: {} },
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
      currentRow: { id: VERSION_ID, version: 1, json_payload: {} },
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
      currentRow: { id: VERSION_ID, version: 1, json_payload: initialPayload },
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
      currentRow: { id: VERSION_ID, version: 1, json_payload: initialPayload },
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

  it('CAS miss returns status=stale with the actual current version', async () => {
    // Initial read returns version=1; expectedVersion=1 matches so the
    // saver proceeds to UPDATE, which then fails the CAS (returns empty).
    // The re-read returns version=5 (a parallel writer bumped past).
    //
    // The current saver implementation does an in-memory CAS check BEFORE the
    // UPDATE — so to trigger the CAS-miss path, we must have the read match
    // and the UPDATE return empty.

    const initialPayload: EditorialGuidelinePayload = {
      schema_version: 1,
      sections: {},
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
    }

    const { client } = buildClient({
      currentRow: { id: VERSION_ID, version: 1, json_payload: initialPayload },
      casReturnRows: [], // CAS miss
      rereadVersion: 5,
    })

    const result = await saveGuidelineInPlace(client, {
      versionId: VERSION_ID,
      jsonPayloadPatch: { transcript_draft: 'hi' },
      expectedVersion: 1,
      editSource: 'am_inline',
    })

    expect(result).toEqual({ status: 'stale', currentVersion: 5 })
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
      currentRow: { id: VERSION_ID, version: 7, json_payload: initialPayload },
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
})
