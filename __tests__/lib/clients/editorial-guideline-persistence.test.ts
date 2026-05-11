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

function makeInsertVersionMock(opts: {
  maxVersionRow?: { version_number: number } | null
  insertResult: {
    data: Record<string, unknown> | null
    error?: unknown
  }
  updateError?: unknown
}) {
  // .from('editorial_guideline_versions').update({...}).eq(...).eq(...)
  const updateEqIsCurrent = vi
    .fn()
    .mockResolvedValue({ error: opts.updateError ?? null })
  const updateEqId = vi.fn().mockReturnValue({ eq: updateEqIsCurrent })
  const update = vi.fn().mockReturnValue({ eq: updateEqId })

  // .from('editorial_guideline_versions').select('version_number').eq(...).order(...).limit(...).maybeSingle()
  const selectMaybeSingle = vi
    .fn()
    .mockResolvedValue({ data: opts.maxVersionRow ?? null, error: null })
  const limit = vi.fn().mockReturnValue({ maybeSingle: selectMaybeSingle })
  const order = vi.fn().mockReturnValue({ limit })
  const selectEq = vi.fn().mockReturnValue({ order })
  const select = vi.fn().mockReturnValue({ eq: selectEq })

  // .from(...).insert(...).select('*').single()
  const insertSingle = vi
    .fn()
    .mockResolvedValue({ data: opts.insertResult.data, error: opts.insertResult.error ?? null })
  const insertSelect = vi.fn().mockReturnValue({ single: insertSingle })
  const insert = vi.fn().mockReturnValue({ select: insertSelect })

  return {
    client: {
      from: vi.fn().mockReturnValue({ update, select, insert }),
    },
    spies: { update, select, insert, updateEqId, updateEqIsCurrent },
  }
}

describe('insertGuidelineVersion', () => {
  it('marks prior versions stale before inserting', async () => {
    const { client, spies } = makeInsertVersionMock({
      maxVersionRow: { version_number: 2 },
      insertResult: {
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

    expect(spies.update).toHaveBeenCalledWith({ is_current: false })
    expect(spies.updateEqId).toHaveBeenCalledWith(
      'editorial_guideline_id',
      GUIDELINE_ID,
    )
    expect(spies.updateEqIsCurrent).toHaveBeenCalledWith('is_current', true)
  })

  it('inserts with version_number = MAX + 1 when prior versions exist', async () => {
    const { client, spies } = makeInsertVersionMock({
      maxVersionRow: { version_number: 7 },
      insertResult: {
        data: {
          id: VERSION_ID,
          version_number: 8,
          version: 1,
        },
      },
    })

    await insertGuidelineVersion(client as never, {
      guidelineId: GUIDELINE_ID,
      jsonPayload: { schema_version: 1, foo: 'bar' },
      createdByUserId: STAFF_USER_ID,
    })

    expect(spies.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        editorial_guideline_id: GUIDELINE_ID,
        version_number: 8,
        is_current: true,
        is_approved: false,
        version: 1,
        created_by: STAFF_USER_ID,
      }),
    )
  })

  it('starts at version_number = 1 when no prior versions exist', async () => {
    const { client, spies } = makeInsertVersionMock({
      maxVersionRow: null,
      insertResult: {
        data: { id: VERSION_ID, version_number: 1, version: 1 },
      },
    })

    await insertGuidelineVersion(client as never, {
      guidelineId: GUIDELINE_ID,
      jsonPayload: {},
      createdByUserId: STAFF_USER_ID,
    })

    expect(spies.insert).toHaveBeenCalledWith(
      expect.objectContaining({ version_number: 1 }),
    )
  })

  it('throws when the stale-versions UPDATE fails', async () => {
    const { client } = makeInsertVersionMock({
      updateError: { message: 'rls violation' },
      insertResult: { data: null },
    })

    await expect(
      insertGuidelineVersion(client as never, {
        guidelineId: GUIDELINE_ID,
        jsonPayload: {},
        createdByUserId: STAFF_USER_ID,
      }),
    ).rejects.toThrow(/mark prior guideline versions stale/)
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
  })
})
