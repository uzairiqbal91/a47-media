/**
 * Tests for `src/lib/clients/editorial-guideline-rollback.ts` (U3).
 *
 * Rollback semantics (R27):
 *   - Read the source version's json_payload
 *   - Reject if the source belongs to a different guideline
 *   - Compute MAX(version_number) + 1 for the target guideline
 *   - Mark all `is_current=true` rows stale
 *   - INSERT new row with is_current=true, is_approved=false (approval does
 *     NOT transfer), version=1, json_payload copied verbatim
 *   - Write audit row
 *
 * We assert:
 *   - happy path (json_payload copied, audit written, prior current flipped)
 *   - approved source → new row stays is_approved=false
 *   - wrong-guideline source → status='wrong_guideline'
 *   - source-not-found → status='source_not_found'
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { rollbackToVersion } from '@/lib/clients/editorial-guideline-rollback'

const GUIDELINE_ID = '11111111-1111-1111-1111-111111111111'
const OTHER_GUIDELINE_ID = '99999999-9999-9999-9999-999999999999'
const SOURCE_VERSION_ID = '22222222-2222-2222-2222-222222222222'
const NEW_VERSION_ID = '33333333-3333-3333-3333-333333333333'
const STAFF_USER_ID = '44444444-4444-4444-4444-444444444444'
const WORKSPACE_ID = '55555555-5555-5555-5555-555555555555'

beforeEach(() => {
  vi.clearAllMocks()
})

/**
 * Helper to build the multi-table Supabase mock for the rollback flow.
 *
 * Call order from the helper:
 *   1. `editorial_guideline_versions` .select(...).eq('id', X).maybeSingle()      READ source
 *   2. `editorial_guideline_versions` .select('version_number').eq(...).order().limit().maybeSingle()
 *   3. `editorial_guideline_versions` .update(...).eq(...).eq(...)                clear is_current
 *   4. `editorial_guideline_versions` .insert(...).select('*').single()           insert new
 *   5. `editorial_guidelines` .select(...).eq(...).maybeSingle()                  workspace lookup
 *   6. `client_workspace_audit_log` .insert(...)                                  audit row
 */
function buildClient(opts: {
  sourceRow: {
    id: string
    editorial_guideline_id: string
    version_number: number
    json_payload: Record<string, unknown>
  } | null
  maxVersionRow?: { version_number: number } | null
  newRow?: Record<string, unknown>
}) {
  // Source read
  const readMaybe = vi.fn().mockResolvedValue({ data: opts.sourceRow, error: null })
  const readEq = vi.fn().mockReturnValue({ maybeSingle: readMaybe })
  const readSelect = vi.fn().mockReturnValue({ eq: readEq })

  // MAX(version_number) read
  const maxMaybe = vi
    .fn()
    .mockResolvedValue({ data: opts.maxVersionRow ?? null, error: null })
  const maxLimit = vi.fn().mockReturnValue({ maybeSingle: maxMaybe })
  const maxOrder = vi.fn().mockReturnValue({ limit: maxLimit })
  const maxEq = vi.fn().mockReturnValue({ order: maxOrder })
  const maxSelect = vi.fn().mockReturnValue({ eq: maxEq })

  // Clear is_current update
  const clearEq2 = vi.fn().mockResolvedValue({ error: null })
  const clearEq1 = vi.fn().mockReturnValue({ eq: clearEq2 })
  const update = vi.fn().mockReturnValue({ eq: clearEq1 })

  // Insert new row
  const insertSingle = vi.fn().mockResolvedValue({
    data: opts.newRow ?? {
      id: NEW_VERSION_ID,
      version_number: 5,
      version: 1,
      is_current: true,
      is_approved: false,
    },
    error: null,
  })
  const insertSelect = vi.fn().mockReturnValue({ single: insertSingle })
  const insert = vi.fn().mockReturnValue({ select: insertSelect })

  // Workspace lookup
  const wsMaybe = vi.fn().mockResolvedValue({
    data: { client_workspace_id: WORKSPACE_ID },
    error: null,
  })
  const wsEq = vi.fn().mockReturnValue({ maybeSingle: wsMaybe })
  const wsSelect = vi.fn().mockReturnValue({ eq: wsEq })

  // Audit insert
  const auditInsert = vi.fn().mockResolvedValue({ error: null })

  let evgIndex = 0
  const from = vi.fn().mockImplementation((tableName: string) => {
    if (tableName === 'editorial_guideline_versions') {
      const i = evgIndex
      evgIndex++
      if (i === 0) return { select: readSelect }
      if (i === 1) return { select: maxSelect }
      if (i === 2) return { update }
      return { insert }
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
    spies: { from, update, insert, auditInsert, clearEq1, clearEq2 },
  }
}

describe('rollbackToVersion', () => {
  it('happy path: creates new row with copy-forward payload, prior current flipped, audit written', async () => {
    const sourcePayload = {
      schema_version: 1,
      sections: { section_3: { fields: { 'section_3.primary_beats': { value: ['x'], marker: 'INFERRED' } } } },
    }

    const { client, spies } = buildClient({
      sourceRow: {
        id: SOURCE_VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version_number: 1,
        json_payload: sourcePayload,
      },
      maxVersionRow: { version_number: 4 },
      newRow: {
        id: NEW_VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version_number: 5,
        version: 1,
        is_current: true,
        is_approved: false,
        json_payload: sourcePayload,
      },
    })

    const result = await rollbackToVersion(client, {
      guidelineId: GUIDELINE_ID,
      sourceVersionId: SOURCE_VERSION_ID,
      createdByUserId: STAFF_USER_ID,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.newVersion.version_number).toBe(5)
      expect(result.newVersion.is_approved).toBe(false)
    }

    // Insert call carries the source payload verbatim + is_approved=false.
    expect(spies.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        editorial_guideline_id: GUIDELINE_ID,
        version_number: 5,
        json_payload: sourcePayload,
        is_current: true,
        is_approved: false,
        version: 1,
        created_by: STAFF_USER_ID,
      }),
    )

    // Prior current rows flipped.
    expect(spies.update).toHaveBeenCalledWith({ is_current: false })
    expect(spies.clearEq1).toHaveBeenCalledWith(
      'editorial_guideline_id',
      GUIDELINE_ID,
    )
    expect(spies.clearEq2).toHaveBeenCalledWith('is_current', true)

    // Audit row written.
    expect(spies.auditInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        client_workspace_id: WORKSPACE_ID,
        field: 'editorial_guideline_rolled_back',
        changed_by: STAFF_USER_ID,
        old_value: {
          source_version_id: SOURCE_VERSION_ID,
          source_version_number: 1,
        },
      }),
    )
  })

  it('starts version_number at 1 when the parent has no prior versions', async () => {
    const { client, spies } = buildClient({
      sourceRow: {
        id: SOURCE_VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version_number: 1,
        json_payload: {},
      },
      maxVersionRow: null,
      newRow: {
        id: NEW_VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version_number: 1,
        version: 1,
        is_current: true,
        is_approved: false,
      },
    })

    await rollbackToVersion(client, {
      guidelineId: GUIDELINE_ID,
      sourceVersionId: SOURCE_VERSION_ID,
      createdByUserId: STAFF_USER_ID,
    })

    expect(spies.insert).toHaveBeenCalledWith(
      expect.objectContaining({ version_number: 1 }),
    )
  })

  it('rolling back from an approved source still produces is_approved=false (approval does NOT transfer)', async () => {
    // The source payload may have markers that say "confirmed" but that's
    // unrelated — what matters is that the NEW row goes in with is_approved=false
    // regardless of what the source had.
    const { client, spies } = buildClient({
      sourceRow: {
        id: SOURCE_VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version_number: 2,
        json_payload: { schema_version: 1, sections: {} },
      },
      maxVersionRow: { version_number: 3 },
    })

    await rollbackToVersion(client, {
      guidelineId: GUIDELINE_ID,
      sourceVersionId: SOURCE_VERSION_ID,
      createdByUserId: STAFF_USER_ID,
    })

    const insertArg = spies.insert.mock.calls[0][0] as Record<string, unknown>
    expect(insertArg.is_approved).toBe(false)
    expect(insertArg.version).toBe(1)
  })

  it('returns wrong_guideline when the source version belongs to another guideline', async () => {
    const { client, spies } = buildClient({
      sourceRow: {
        id: SOURCE_VERSION_ID,
        editorial_guideline_id: OTHER_GUIDELINE_ID,
        version_number: 1,
        json_payload: {},
      },
    })

    const result = await rollbackToVersion(client, {
      guidelineId: GUIDELINE_ID,
      sourceVersionId: SOURCE_VERSION_ID,
      createdByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ status: 'wrong_guideline' })
    expect(spies.update).not.toHaveBeenCalled()
    expect(spies.insert).not.toHaveBeenCalled()
  })

  it('returns source_not_found when no row matches the sourceVersionId', async () => {
    const { client, spies } = buildClient({
      sourceRow: null,
    })

    const result = await rollbackToVersion(client, {
      guidelineId: GUIDELINE_ID,
      sourceVersionId: SOURCE_VERSION_ID,
      createdByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ status: 'source_not_found' })
    expect(spies.update).not.toHaveBeenCalled()
    expect(spies.insert).not.toHaveBeenCalled()
  })
})
