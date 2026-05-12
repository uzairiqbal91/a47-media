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
 * Call order from the helper (C-005 atomic-RPC variant):
 *   1. `editorial_guideline_versions` .select(...).eq('id', X).maybeSingle()      READ source
 *   2. `rpc('replace_current_editorial_guideline_version', { … })`                atomic flip+insert
 *   3. `editorial_guidelines` .select(...).eq(...).maybeSingle()                  workspace lookup
 *   4. `client_workspace_audit_log` .insert(...)                                  audit row
 */
function buildClient(opts: {
  sourceRow: {
    id: string
    editorial_guideline_id: string
    version_number: number
    json_payload: Record<string, unknown>
  } | null
  /** Row returned by the RPC. Defaults to a sensible new-version shape. */
  newRow?: Record<string, unknown>
  rpcError?: { message: string } | null
}) {
  // Source read
  const readMaybe = vi.fn().mockResolvedValue({ data: opts.sourceRow, error: null })
  const readEq = vi.fn().mockReturnValue({ maybeSingle: readMaybe })
  const readSelect = vi.fn().mockReturnValue({ eq: readEq })

  // Workspace lookup
  const wsMaybe = vi.fn().mockResolvedValue({
    data: { client_workspace_id: WORKSPACE_ID },
    error: null,
  })
  const wsEq = vi.fn().mockReturnValue({ maybeSingle: wsMaybe })
  const wsSelect = vi.fn().mockReturnValue({ eq: wsEq })

  // Audit insert
  const auditInsert = vi.fn().mockResolvedValue({ error: null })

  // RPC for atomic flip+insert
  const rpc = vi.fn().mockResolvedValue({
    data:
      opts.newRow ??
      {
        id: NEW_VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version_number: 5,
        version: 1,
        is_current: true,
        is_approved: false,
      },
    error: opts.rpcError ?? null,
  })

  const from = vi.fn().mockImplementation((tableName: string) => {
    if (tableName === 'editorial_guideline_versions') {
      return { select: readSelect }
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
    client: { from, rpc } as never,
    spies: { from, rpc, auditInsert },
  }
}

describe('rollbackToVersion', () => {
  it('happy path: atomic RPC creates new row with copy-forward payload + audit written', async () => {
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

    // RPC called with the source payload verbatim + is_approved=false.
    expect(spies.rpc).toHaveBeenCalledWith(
      'replace_current_editorial_guideline_version',
      expect.objectContaining({
        p_guideline_id: GUIDELINE_ID,
        p_json_payload: sourcePayload,
        p_created_by: STAFF_USER_ID,
        p_is_approved: false,
        // Pass null to let the function compute MAX+1 under its row lock.
        p_version_number: null,
      }),
    )

    // Audit row written — B7 / test-008 asserts both old_value AND new_value
    // shapes so a future change can't silently drop either side. For
    // rollback the captured shape is:
    //   old_value: { source_version_id, source_version_number }
    //   new_value: { new_version_id, new_version_number }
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
    const auditArg = spies.auditInsert.mock.calls[0][0] as {
      old_value: Record<string, unknown>
      new_value: Record<string, unknown>
    }
    expect(auditArg.old_value).toEqual({
      source_version_id: SOURCE_VERSION_ID,
      source_version_number: 1,
    })
    expect(auditArg.new_value).toEqual({
      new_version_id: NEW_VERSION_ID,
      new_version_number: 5,
    })
  })

  it('returns the row shape produced by the RPC verbatim', async () => {
    // The RPC's responsibility is to flip + insert in one transaction; the
    // version_number is computed inside Postgres. The helper just surfaces
    // the inserted row to the caller.
    const { client } = buildClient({
      sourceRow: {
        id: SOURCE_VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version_number: 1,
        json_payload: {},
      },
      newRow: {
        id: NEW_VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version_number: 1,
        version: 1,
        is_current: true,
        is_approved: false,
      },
    })

    const result = await rollbackToVersion(client, {
      guidelineId: GUIDELINE_ID,
      sourceVersionId: SOURCE_VERSION_ID,
      createdByUserId: STAFF_USER_ID,
    })

    if (result.status === 'ok') {
      expect(result.newVersion.version_number).toBe(1)
    }
  })

  it('rolling back from an approved source still produces is_approved=false (approval does NOT transfer)', async () => {
    const { client, spies } = buildClient({
      sourceRow: {
        id: SOURCE_VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version_number: 2,
        json_payload: { schema_version: 1, sections: {} },
      },
    })

    await rollbackToVersion(client, {
      guidelineId: GUIDELINE_ID,
      sourceVersionId: SOURCE_VERSION_ID,
      createdByUserId: STAFF_USER_ID,
    })

    expect(spies.rpc).toHaveBeenCalledWith(
      'replace_current_editorial_guideline_version',
      expect.objectContaining({ p_is_approved: false }),
    )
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
    expect(spies.rpc).not.toHaveBeenCalled()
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
    expect(spies.rpc).not.toHaveBeenCalled()
  })

  it('atomic surface: if the RPC errors, the whole rollback throws — no partial state visible to the caller', async () => {
    // The Postgres function wraps both writes in one transaction. If
    // either write fails, the entire transaction rolls back — there's no
    // "prior cleared but new insert missing" scenario any more. We assert
    // that the helper surfaces the failure cleanly.
    const { client } = buildClient({
      sourceRow: {
        id: SOURCE_VERSION_ID,
        editorial_guideline_id: GUIDELINE_ID,
        version_number: 1,
        json_payload: {},
      },
      rpcError: { message: 'simulated FK violation' },
    })

    await expect(
      rollbackToVersion(client, {
        guidelineId: GUIDELINE_ID,
        sourceVersionId: SOURCE_VERSION_ID,
        createdByUserId: STAFF_USER_ID,
      }),
    ).rejects.toThrow(/simulated FK violation/)
  })
})
