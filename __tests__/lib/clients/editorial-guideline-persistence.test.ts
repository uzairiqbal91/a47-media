/**
 * Tests for `src/lib/clients/editorial-guideline-persistence.ts` (U3).
 *
 * Mock the Supabase client at the call-chain level. Each test wires a small
 * fluent stub mirroring the implementation's call shape. We cover:
 *
 *   - upsertEditorialGuideline: fast path (existing row), slow path (insert),
 *     23505 recovery
 *   - insertGuidelineVersion: marks priors stale, computes version_number,
 *     INSERTs with `is_approved=false, version=1`
 *   - getCurrentGuidelineVersion: null when parent missing, null when no
 *     current row, returns row when both exist
 *   - getCurrentApprovedVersion: fast path (current+approved), fallback to
 *     most-recent-approved when no current row is approved, null when no row
 *     has ever been approved
 *   - getGuidelineVersionHistory: returns rows sorted DESC with creator
 *     names resolved via batched `.in()` lookup
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  upsertEditorialGuideline,
  insertGuidelineVersion,
  getCurrentGuidelineVersion,
  getCurrentApprovedVersion,
  getGuidelineVersionHistory,
} from '@/lib/clients/editorial-guideline-persistence'

const WORKSPACE_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const STAFF_USER_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const GUIDELINE_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
const VERSION_ID = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
const OTHER_VERSION_ID = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'

beforeEach(() => {
  vi.clearAllMocks()
})

// ────────────────────────────────────────────────────────────
// upsertEditorialGuideline
// ────────────────────────────────────────────────────────────

describe('upsertEditorialGuideline', () => {
  it('returns the existing guideline id when a parent row already exists', async () => {
    const maybeSingle = vi
      .fn()
      .mockResolvedValue({ data: { id: GUIDELINE_ID }, error: null })
    const is = vi.fn().mockReturnValue({ maybeSingle })
    const eq = vi.fn().mockReturnValue({ is })
    const select = vi.fn().mockReturnValue({ eq })
    const insert = vi.fn()

    const client = {
      from: vi.fn().mockReturnValue({ select, insert }),
    }

    const result = await upsertEditorialGuideline(client as never, {
      workspaceId: WORKSPACE_ID,
      createdByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ id: GUIDELINE_ID, created: false })
    expect(insert).not.toHaveBeenCalled()
  })

  it('inserts a new parent row when none exists', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    const is = vi.fn().mockReturnValue({ maybeSingle })
    const eq = vi.fn().mockReturnValue({ is })
    const select = vi.fn().mockReturnValue({ eq })

    const insertSingle = vi
      .fn()
      .mockResolvedValue({ data: { id: GUIDELINE_ID }, error: null })
    const insertSelect = vi.fn().mockReturnValue({ single: insertSingle })
    const insert = vi.fn().mockReturnValue({ select: insertSelect })

    const client = {
      from: vi.fn().mockReturnValue({ select, insert }),
    }

    const result = await upsertEditorialGuideline(client as never, {
      workspaceId: WORKSPACE_ID,
      createdByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ id: GUIDELINE_ID, created: true })
    expect(insert).toHaveBeenCalledWith({
      client_workspace_id: WORKSPACE_ID,
    })
  })

  it('recovers via re-select when INSERT 23505s (concurrent inserter wins)', async () => {
    // First lookup — empty.
    const maybeSingle1 = vi.fn().mockResolvedValue({ data: null, error: null })
    const is1 = vi.fn().mockReturnValue({ maybeSingle: maybeSingle1 })
    const eq1 = vi.fn().mockReturnValue({ is: is1 })

    // Retry — row now exists.
    const single2 = vi
      .fn()
      .mockResolvedValue({ data: { id: GUIDELINE_ID }, error: null })
    const is2 = vi.fn().mockReturnValue({ single: single2 })
    const eq2 = vi.fn().mockReturnValue({ is: is2 })

    const select = vi
      .fn()
      .mockReturnValueOnce({ eq: eq1 })
      .mockReturnValueOnce({ eq: eq2 })

    const insertSingle = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '23505', message: 'duplicate' },
    })
    const insertSelect = vi.fn().mockReturnValue({ single: insertSingle })
    const insert = vi.fn().mockReturnValue({ select: insertSelect })

    const client = {
      from: vi.fn().mockReturnValue({ select, insert }),
    }

    const result = await upsertEditorialGuideline(client as never, {
      workspaceId: WORKSPACE_ID,
      createdByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ id: GUIDELINE_ID, created: false })
    expect(select).toHaveBeenCalledTimes(2)
  })
})

// ────────────────────────────────────────────────────────────
// insertGuidelineVersion
// ────────────────────────────────────────────────────────────

/**
 * C-005 reshape: insertGuidelineVersion now delegates to the Postgres
 * function `replace_current_editorial_guideline_version`, which performs the
 * flip-prior-and-insert atomically inside a single transaction. The mock
 * mirrors that surface — one rpc() call replaces the previous
 * update().eq().eq() → select().eq().order().limit() → insert().select()
 * triplet.
 */
function makeInsertVersionMock(opts: {
  rpcResult: {
    data: Record<string, unknown> | null
    error?: { message: string } | null
  }
}) {
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: opts.rpcResult.data, error: opts.rpcResult.error ?? null })

  return {
    client: {
      from: vi.fn().mockImplementation(() => ({})),
      rpc,
    },
    spies: { rpc },
  }
}

describe('insertGuidelineVersion', () => {
  it('delegates to replace_current_editorial_guideline_version RPC for atomic flip+insert', async () => {
    const { client, spies } = makeInsertVersionMock({
      rpcResult: {
        data: {
          id: VERSION_ID,
          version_number: 3,
          version: 1,
          is_current: true,
          is_approved: false,
        },
      },
    })

    await insertGuidelineVersion(client as never, {
      guidelineId: GUIDELINE_ID,
      jsonPayload: { schema_version: 1 },
      createdByUserId: STAFF_USER_ID,
    })

    expect(spies.rpc).toHaveBeenCalledWith(
      'replace_current_editorial_guideline_version',
      expect.objectContaining({
        p_guideline_id: GUIDELINE_ID,
        p_json_payload: { schema_version: 1 },
        p_created_by: STAFF_USER_ID,
        p_is_approved: false,
        // null → function picks MAX + 1 atomically under its row lock.
        p_version_number: null,
      }),
    )
  })

  it('passes the json payload verbatim to the RPC', async () => {
    const { client, spies } = makeInsertVersionMock({
      rpcResult: {
        data: { id: VERSION_ID, version_number: 8, version: 1 },
      },
    })

    await insertGuidelineVersion(client as never, {
      guidelineId: GUIDELINE_ID,
      jsonPayload: { schema_version: 1, foo: 'bar' },
      createdByUserId: STAFF_USER_ID,
    })

    expect(spies.rpc).toHaveBeenCalledWith(
      'replace_current_editorial_guideline_version',
      expect.objectContaining({
        p_json_payload: { schema_version: 1, foo: 'bar' },
      }),
    )
  })

  it('returns the row produced by the RPC', async () => {
    const newRow = {
      id: VERSION_ID,
      version_number: 1,
      version: 1,
      is_current: true,
      is_approved: false,
    }
    const { client } = makeInsertVersionMock({ rpcResult: { data: newRow } })

    const result = await insertGuidelineVersion(client as never, {
      guidelineId: GUIDELINE_ID,
      jsonPayload: {},
      createdByUserId: STAFF_USER_ID,
    })

    expect(result).toMatchObject(newRow)
  })

  it('throws when the RPC errors (atomic — neither write committed)', async () => {
    const { client } = makeInsertVersionMock({
      rpcResult: {
        data: null,
        error: { message: 'simulated FK violation' },
      },
    })

    await expect(
      insertGuidelineVersion(client as never, {
        guidelineId: GUIDELINE_ID,
        jsonPayload: {},
        createdByUserId: STAFF_USER_ID,
      }),
    ).rejects.toThrow(/simulated FK violation/)
  })

  it('O2: renders rendered_markdown into the new row when the payload has sections', async () => {
    // A freshly-inserted version ships NULL rendered_markdown (the RPC only takes the payload).
    // For a real (sections-bearing) payload, insertGuidelineVersion renders + writes it so the
    // agent-read invariant holds from creation.
    const newRow = {
      id: VERSION_ID,
      version_number: 1,
      version: 1,
      is_current: true,
      is_approved: false,
      rendered_markdown: null as string | null,
    }
    const rpc = vi.fn().mockResolvedValue({ data: newRow, error: null })
    const updateEq = vi.fn().mockResolvedValue({ error: null })
    const update = vi.fn().mockReturnValue({ eq: updateEq })
    const client = {
      from: vi.fn().mockReturnValue({ update }),
      rpc,
    }

    const payload = {
      schema_version: 1,
      sections: {
        section_3: {
          fields: {
            'section_3.primary_beats': { value: ['Politics', 'Economy'], marker: 'INFERRED' },
          },
        },
      },
    }

    const result = await insertGuidelineVersion(client as never, {
      guidelineId: GUIDELINE_ID,
      jsonPayload: payload,
      createdByUserId: STAFF_USER_ID,
    })

    // The row is updated with a non-empty render reflecting the payload…
    expect(update).toHaveBeenCalledTimes(1)
    const updateArg = update.mock.calls[0][0] as { rendered_markdown?: unknown }
    expect(typeof updateArg.rendered_markdown).toBe('string')
    expect(updateArg.rendered_markdown as string).toContain('Politics')
    expect(updateEq).toHaveBeenCalledWith('id', VERSION_ID)
    // …and the returned row carries it (so callers don't re-read).
    expect(typeof result.rendered_markdown).toBe('string')
    expect(result.rendered_markdown as string).toContain('Economy')
  })

  it('O2: a payload with no sections is a no-op render (never touches the row)', async () => {
    const newRow = { id: VERSION_ID, version_number: 1, version: 1 }
    const rpc = vi.fn().mockResolvedValue({ data: newRow, error: null })
    const update = vi.fn()
    const client = { from: vi.fn().mockReturnValue({ update }), rpc }

    await insertGuidelineVersion(client as never, {
      guidelineId: GUIDELINE_ID,
      jsonPayload: { schema_version: 1 },
      createdByUserId: STAFF_USER_ID,
    })

    // No sections → nothing to render → the row is not updated (and the render never throws).
    expect(update).not.toHaveBeenCalled()
  })
})

// ────────────────────────────────────────────────────────────
// getCurrentGuidelineVersion
// ────────────────────────────────────────────────────────────

describe('getCurrentGuidelineVersion', () => {
  it('returns null when no parent row exists', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    const is = vi.fn().mockReturnValue({ maybeSingle })
    const eq = vi.fn().mockReturnValue({ is })
    const select = vi.fn().mockReturnValue({ eq })

    const client = {
      from: vi.fn().mockReturnValue({ select }),
    }

    const result = await getCurrentGuidelineVersion(client as never, {
      workspaceId: WORKSPACE_ID,
    })
    expect(result).toBeNull()
  })

  it('returns null when parent exists but no current version', async () => {
    const parentMaybe = vi
      .fn()
      .mockResolvedValue({ data: { id: GUIDELINE_ID }, error: null })
    const parentIs = vi.fn().mockReturnValue({ maybeSingle: parentMaybe })
    const parentEq = vi.fn().mockReturnValue({ is: parentIs })
    const parentSelect = vi.fn().mockReturnValue({ eq: parentEq })

    const versionMaybe = vi.fn().mockResolvedValue({ data: null, error: null })
    const versionEq2 = vi.fn().mockReturnValue({ maybeSingle: versionMaybe })
    const versionEq1 = vi.fn().mockReturnValue({ eq: versionEq2 })
    const versionSelect = vi.fn().mockReturnValue({ eq: versionEq1 })

    const client = {
      from: vi
        .fn()
        .mockReturnValueOnce({ select: parentSelect })
        .mockReturnValueOnce({ select: versionSelect }),
    }

    const result = await getCurrentGuidelineVersion(client as never, {
      workspaceId: WORKSPACE_ID,
    })
    expect(result).toBeNull()
  })

  it('returns the current row when both exist', async () => {
    const versionRow = {
      id: VERSION_ID,
      editorial_guideline_id: GUIDELINE_ID,
      version_number: 1,
      version: 3,
      is_current: true,
      is_approved: false,
    }

    const parentMaybe = vi
      .fn()
      .mockResolvedValue({ data: { id: GUIDELINE_ID }, error: null })
    const parentIs = vi.fn().mockReturnValue({ maybeSingle: parentMaybe })
    const parentEq = vi.fn().mockReturnValue({ is: parentIs })
    const parentSelect = vi.fn().mockReturnValue({ eq: parentEq })

    const versionMaybe = vi.fn().mockResolvedValue({ data: versionRow, error: null })
    const versionEq2 = vi.fn().mockReturnValue({ maybeSingle: versionMaybe })
    const versionEq1 = vi.fn().mockReturnValue({ eq: versionEq2 })
    const versionSelect = vi.fn().mockReturnValue({ eq: versionEq1 })

    const client = {
      from: vi
        .fn()
        .mockReturnValueOnce({ select: parentSelect })
        .mockReturnValueOnce({ select: versionSelect }),
    }

    const result = await getCurrentGuidelineVersion(client as never, {
      workspaceId: WORKSPACE_ID,
    })
    expect(result).toMatchObject({ id: VERSION_ID, version: 3, is_current: true })
  })
})

// ────────────────────────────────────────────────────────────
// getCurrentApprovedVersion
// ────────────────────────────────────────────────────────────

describe('getCurrentApprovedVersion', () => {
  it('returns null when no parent row exists', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    const is = vi.fn().mockReturnValue({ maybeSingle })
    const eq = vi.fn().mockReturnValue({ is })
    const select = vi.fn().mockReturnValue({ eq })
    const client = { from: vi.fn().mockReturnValue({ select }) }

    const result = await getCurrentApprovedVersion(client as never, {
      workspaceId: WORKSPACE_ID,
    })
    expect(result).toBeNull()
  })

  it('returns the current+approved row on the fast path', async () => {
    const approvedRow = {
      id: VERSION_ID,
      is_current: true,
      is_approved: true,
      version_number: 2,
    }

    const parentMaybe = vi
      .fn()
      .mockResolvedValue({ data: { id: GUIDELINE_ID }, error: null })
    const parentIs = vi.fn().mockReturnValue({ maybeSingle: parentMaybe })
    const parentEq = vi.fn().mockReturnValue({ is: parentIs })
    const parentSelect = vi.fn().mockReturnValue({ eq: parentEq })

    // Fast path: .eq().eq().eq().maybeSingle()
    const fastMaybe = vi.fn().mockResolvedValue({ data: approvedRow, error: null })
    const fastEq3 = vi.fn().mockReturnValue({ maybeSingle: fastMaybe })
    const fastEq2 = vi.fn().mockReturnValue({ eq: fastEq3 })
    const fastEq1 = vi.fn().mockReturnValue({ eq: fastEq2 })
    const fastSelect = vi.fn().mockReturnValue({ eq: fastEq1 })

    const client = {
      from: vi
        .fn()
        .mockReturnValueOnce({ select: parentSelect })
        .mockReturnValueOnce({ select: fastSelect }),
    }

    const result = await getCurrentApprovedVersion(client as never, {
      workspaceId: WORKSPACE_ID,
    })
    expect(result).toMatchObject({ id: VERSION_ID, is_approved: true })
  })

  it('falls back to the most-recent-approved row when no current row is approved', async () => {
    const historicalApproved = {
      id: OTHER_VERSION_ID,
      is_current: false,
      is_approved: true,
      version_number: 4,
    }

    const parentMaybe = vi
      .fn()
      .mockResolvedValue({ data: { id: GUIDELINE_ID }, error: null })
    const parentIs = vi.fn().mockReturnValue({ maybeSingle: parentMaybe })
    const parentEq = vi.fn().mockReturnValue({ is: parentIs })
    const parentSelect = vi.fn().mockReturnValue({ eq: parentEq })

    // Fast path returns null.
    const fastMaybe = vi.fn().mockResolvedValue({ data: null, error: null })
    const fastEq3 = vi.fn().mockReturnValue({ maybeSingle: fastMaybe })
    const fastEq2 = vi.fn().mockReturnValue({ eq: fastEq3 })
    const fastEq1 = vi.fn().mockReturnValue({ eq: fastEq2 })
    const fastSelect = vi.fn().mockReturnValue({ eq: fastEq1 })

    // Fallback path: .eq().eq().order().limit().maybeSingle()
    const fbMaybe = vi.fn().mockResolvedValue({ data: historicalApproved, error: null })
    const fbLimit = vi.fn().mockReturnValue({ maybeSingle: fbMaybe })
    const fbOrder = vi.fn().mockReturnValue({ limit: fbLimit })
    const fbEq2 = vi.fn().mockReturnValue({ order: fbOrder })
    const fbEq1 = vi.fn().mockReturnValue({ eq: fbEq2 })
    const fbSelect = vi.fn().mockReturnValue({ eq: fbEq1 })

    const client = {
      from: vi
        .fn()
        .mockReturnValueOnce({ select: parentSelect })
        .mockReturnValueOnce({ select: fastSelect })
        .mockReturnValueOnce({ select: fbSelect }),
    }

    const result = await getCurrentApprovedVersion(client as never, {
      workspaceId: WORKSPACE_ID,
    })
    expect(result).toMatchObject({ id: OTHER_VERSION_ID, is_approved: true })
  })

  it('returns null when no version has ever been approved', async () => {
    const parentMaybe = vi
      .fn()
      .mockResolvedValue({ data: { id: GUIDELINE_ID }, error: null })
    const parentIs = vi.fn().mockReturnValue({ maybeSingle: parentMaybe })
    const parentEq = vi.fn().mockReturnValue({ is: parentIs })
    const parentSelect = vi.fn().mockReturnValue({ eq: parentEq })

    const fastMaybe = vi.fn().mockResolvedValue({ data: null, error: null })
    const fastEq3 = vi.fn().mockReturnValue({ maybeSingle: fastMaybe })
    const fastEq2 = vi.fn().mockReturnValue({ eq: fastEq3 })
    const fastEq1 = vi.fn().mockReturnValue({ eq: fastEq2 })
    const fastSelect = vi.fn().mockReturnValue({ eq: fastEq1 })

    const fbMaybe = vi.fn().mockResolvedValue({ data: null, error: null })
    const fbLimit = vi.fn().mockReturnValue({ maybeSingle: fbMaybe })
    const fbOrder = vi.fn().mockReturnValue({ limit: fbLimit })
    const fbEq2 = vi.fn().mockReturnValue({ order: fbOrder })
    const fbEq1 = vi.fn().mockReturnValue({ eq: fbEq2 })
    const fbSelect = vi.fn().mockReturnValue({ eq: fbEq1 })

    const client = {
      from: vi
        .fn()
        .mockReturnValueOnce({ select: parentSelect })
        .mockReturnValueOnce({ select: fastSelect })
        .mockReturnValueOnce({ select: fbSelect }),
    }

    const result = await getCurrentApprovedVersion(client as never, {
      workspaceId: WORKSPACE_ID,
    })
    expect(result).toBeNull()
  })
})

// ────────────────────────────────────────────────────────────
// getGuidelineVersionHistory
// ────────────────────────────────────────────────────────────

describe('getGuidelineVersionHistory', () => {
  it('returns an empty array when no parent guideline row exists', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    const is = vi.fn().mockReturnValue({ maybeSingle })
    const eq = vi.fn().mockReturnValue({ is })
    const select = vi.fn().mockReturnValue({ eq })
    const client = { from: vi.fn().mockReturnValue({ select }) }

    const result = await getGuidelineVersionHistory(client as never, {
      workspaceId: WORKSPACE_ID,
    })
    expect(result).toEqual([])
  })

  it('returns versions sorted DESC with creator names resolved', async () => {
    const rows = [
      {
        id: VERSION_ID,
        version_number: 2,
        json_payload: { schema_version: 1 },
        rendered_markdown: null,
        is_current: true,
        is_approved: false,
        approved_by_name: null,
        approved_at: null,
        version_at_approval: null,
        version: 4,
        created_at: '2026-05-11T10:00:00Z',
        created_by: STAFF_USER_ID,
      },
      {
        id: OTHER_VERSION_ID,
        version_number: 1,
        json_payload: { schema_version: 1 },
        rendered_markdown: 'md',
        is_current: false,
        is_approved: true,
        approved_by_name: 'Andre Teow',
        approved_at: '2026-05-10T09:00:00Z',
        version_at_approval: 5,
        version: 6,
        created_at: '2026-05-10T08:00:00Z',
        created_by: STAFF_USER_ID,
      },
    ]

    // Parent lookup.
    const parentMaybe = vi
      .fn()
      .mockResolvedValue({ data: { id: GUIDELINE_ID }, error: null })
    const parentIs = vi.fn().mockReturnValue({ maybeSingle: parentMaybe })
    const parentEq = vi.fn().mockReturnValue({ is: parentIs })
    const parentSelect = vi.fn().mockReturnValue({ eq: parentEq })

    // Versions select chain: .select(...).eq(...).order(...)
    const versionOrder = vi.fn().mockResolvedValue({ data: rows, error: null })
    const versionEq = vi.fn().mockReturnValue({ order: versionOrder })
    const versionSelect = vi.fn().mockReturnValue({ eq: versionEq })

    // Publishers .in() chain: .select(...).in(...)
    const publishersIn = vi.fn().mockResolvedValue({
      data: [{ id: STAFF_USER_ID, name: 'Andre Teow', display_name: 'Andre' }],
      error: null,
    })
    const publishersSelect = vi.fn().mockReturnValue({ in: publishersIn })

    const client = {
      from: vi.fn().mockImplementation((tableName: string) => {
        if (tableName === 'editorial_guidelines') {
          return { select: parentSelect }
        }
        if (tableName === 'editorial_guideline_versions') {
          return { select: versionSelect }
        }
        if (tableName === 'publishers') {
          return { select: publishersSelect }
        }
        throw new Error(`unexpected from(${tableName})`)
      }),
    }

    const result = await getGuidelineVersionHistory(client as never, {
      workspaceId: WORKSPACE_ID,
    })

    expect(result).toHaveLength(2)
    expect(result[0]).toMatchObject({
      id: VERSION_ID,
      version_number: 2,
      created_by_name: 'Andre',
    })
    expect(result[1]).toMatchObject({
      id: OTHER_VERSION_ID,
      version_number: 1,
      is_approved: true,
      approved_by_name: 'Andre Teow',
    })
    // B3 / api-004: raw `created_by` UUID must NOT appear in the entries —
    // only the resolved `created_by_name`. Mirrors the lens-versions sibling
    // route. Defense-in-depth against a future widening of the staff gate.
    for (const entry of result) {
      expect(entry).not.toHaveProperty('created_by')
    }
  })
})
