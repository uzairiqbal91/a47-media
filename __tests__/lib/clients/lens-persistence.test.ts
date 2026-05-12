/**
 * Tests for `src/lib/clients/lens-persistence.ts` (U4).
 *
 * We mock the Supabase client at the call-chain level: each test builds a
 * tiny fluent stub that mirrors the shape `lens-persistence.ts` uses. This
 * keeps the tests close to the implementation without requiring a live DB.
 *
 * Scenarios covered:
 *   - upsertLensForType: fast path (existing row), slow path (insert),
 *     concurrent-insert recovery via 23505
 *   - insertLensVersion: marks priors stale, computes version_number = MAX+1,
 *     starts at 1 when no prior versions
 *   - getCurrentLensVersion: null when lens missing, null when no current
 *     version, returns the version when both exist
 *   - getMasterLensMarkdown: pure-function checks (lens_type guard, missing
 *     payload, present payload)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  getCurrentLensVersion,
  getMasterLensMarkdown,
  insertLensVersion,
  upsertLensForType,
} from '@/lib/clients/lens-persistence'

const WORKSPACE_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const STAFF_USER_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const LENS_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
const VERSION_ID = 'dddddddd-dddd-dddd-dddd-dddddddddddd'

beforeEach(() => {
  vi.clearAllMocks()
})

// ────────────────────────────────────────────────────────────
// upsertLensForType
// ────────────────────────────────────────────────────────────

describe('upsertLensForType', () => {
  it('returns the existing lens id when a row already exists (fast path)', async () => {
    // .from('lenses').select('id').eq(...).eq(...).maybeSingle()
    const maybeSingle = vi
      .fn()
      .mockResolvedValue({ data: { id: LENS_ID }, error: null })
    // Lens lookups chain `.is('archived_at', null)` between the second eq()
    // and the terminal (soft-delete filter, post-PR-222 P2 #14).
    const isArchivedNull = vi.fn().mockReturnValue({ maybeSingle })
    const eq2 = vi.fn().mockReturnValue({ is: isArchivedNull })
    const eq1 = vi.fn().mockReturnValue({ eq: eq2 })
    const select = vi.fn().mockReturnValue({ eq: eq1 })
    const insert = vi.fn() // should NOT be called

    const client = {
      from: vi.fn().mockReturnValue({ select, insert }),
    }

    const result = await upsertLensForType(client as never, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      lensType: 'sample',
      createdByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ lensId: LENS_ID })
    expect(client.from).toHaveBeenCalledWith('lenses')
    expect(eq1).toHaveBeenCalledWith('client_workspace_id', WORKSPACE_ID)
    expect(eq2).toHaveBeenCalledWith('lens_type', 'sample')
    expect(insert).not.toHaveBeenCalled()
  })

  it('inserts a new lens row when none exists (slow path)', async () => {
    // select() chain returns null (no existing row), insert() returns new id
    const maybeSingleSelect = vi
      .fn()
      .mockResolvedValue({ data: null, error: null })
    const isSelect = vi.fn().mockReturnValue({ maybeSingle: maybeSingleSelect })
    const eq2Select = vi.fn().mockReturnValue({ is: isSelect })
    const eq1Select = vi.fn().mockReturnValue({ eq: eq2Select })
    const select = vi.fn().mockReturnValue({ eq: eq1Select })

    const singleInsert = vi
      .fn()
      .mockResolvedValue({ data: { id: LENS_ID }, error: null })
    const selectInsert = vi.fn().mockReturnValue({ single: singleInsert })
    const insert = vi.fn().mockReturnValue({ select: selectInsert })

    const client = {
      from: vi.fn().mockReturnValue({ select, insert }),
    }

    const result = await upsertLensForType(client as never, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      lensType: 'master',
      createdByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ lensId: LENS_ID })
    expect(insert).toHaveBeenCalledWith({
      publisher_id: STAFF_USER_ID,
      name: 'Acme — master',
      client_workspace_id: WORKSPACE_ID,
      lens_type: 'master',
    })
  })

  it('recovers via re-select when INSERT 23505s (concurrent inserter wins)', async () => {
    // First select: no row.
    const maybeSingleSelect = vi
      .fn()
      .mockResolvedValue({ data: null, error: null })
    const isSelect = vi.fn().mockReturnValue({ maybeSingle: maybeSingleSelect })
    const eq2Select = vi.fn().mockReturnValue({ is: isSelect })
    const eq1Select = vi.fn().mockReturnValue({ eq: eq2Select })

    // Re-select after 23505: row exists.
    const singleRetry = vi
      .fn()
      .mockResolvedValue({ data: { id: LENS_ID }, error: null })
    const isRetry = vi.fn().mockReturnValue({ single: singleRetry })
    const eq2Retry = vi.fn().mockReturnValue({ is: isRetry })
    const eq1Retry = vi.fn().mockReturnValue({ eq: eq2Retry })

    // Select chain is called twice — first time .maybeSingle(), then .single() retry.
    // The fluent chain returns different terminals; we just need to wire both
    // through a select that returns a chain that ends in the right terminal.
    // Simplest: have `select` return different chains per call.
    const select = vi
      .fn()
      .mockReturnValueOnce({ eq: eq1Select }) // first lookup
      .mockReturnValueOnce({ eq: eq1Retry }) // retry after 23505

    // INSERT returns a 23505 error.
    const singleInsert = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '23505', message: 'duplicate key value' },
    })
    const selectInsert = vi.fn().mockReturnValue({ single: singleInsert })
    const insert = vi.fn().mockReturnValue({ select: selectInsert })

    const client = {
      from: vi.fn().mockReturnValue({ select, insert }),
    }

    const result = await upsertLensForType(client as never, {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      lensType: 'qa',
      createdByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ lensId: LENS_ID })
    expect(select).toHaveBeenCalledTimes(2)
  })

  it('throws when INSERT fails with a non-23505 error', async () => {
    const maybeSingleSelect = vi
      .fn()
      .mockResolvedValue({ data: null, error: null })
    const isSelect = vi.fn().mockReturnValue({ maybeSingle: maybeSingleSelect })
    const eq2Select = vi.fn().mockReturnValue({ is: isSelect })
    const eq1Select = vi.fn().mockReturnValue({ eq: eq2Select })
    const select = vi.fn().mockReturnValue({ eq: eq1Select })

    const singleInsert = vi.fn().mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'permission denied' },
    })
    const selectInsert = vi.fn().mockReturnValue({ single: singleInsert })
    const insert = vi.fn().mockReturnValue({ select: selectInsert })

    const client = {
      from: vi.fn().mockReturnValue({ select, insert }),
    }

    await expect(
      upsertLensForType(client as never, {
        workspaceId: WORKSPACE_ID,
        workspaceName: 'Acme',
        lensType: 'sample',
        createdByUserId: STAFF_USER_ID,
      })
    ).rejects.toThrow(/permission denied/)
  })
})

// ────────────────────────────────────────────────────────────
// insertLensVersion
// ────────────────────────────────────────────────────────────

/**
 * Build a Supabase mock that handles `insertLensVersion`'s three steps:
 *   1. .from('lens_versions').update(...).eq('lens_id', ...).eq('is_current', true)
 *   2. .from('lens_versions').select('version_number').eq('lens_id', ...).order(...).limit(...).maybeSingle()
 *   3. .from('lens_versions').insert(...).select(...).single()
 *
 * Each call to `.from()` returns a new chain object containing all three
 * possible terminals so the implementation can use whichever it needs.
 */
function makeLensVersionMock(opts: {
  updateError?: unknown
  maxVersionRow?: { version_number: number } | null
  maxVersionError?: unknown
  insertResult: {
    data: { id: string; version_number: number; json_payload: unknown } | null
    error?: unknown
  }
}) {
  const updateEqIsCurrent = vi
    .fn()
    .mockResolvedValue({ error: opts.updateError ?? null })
  const updateEqLensId = vi
    .fn()
    .mockReturnValue({ eq: updateEqIsCurrent })
  const update = vi.fn().mockReturnValue({ eq: updateEqLensId })

  const selectMaybeSingle = vi.fn().mockResolvedValue({
    data: opts.maxVersionRow ?? null,
    error: opts.maxVersionError ?? null,
  })
  const limit = vi.fn().mockReturnValue({ maybeSingle: selectMaybeSingle })
  const order = vi.fn().mockReturnValue({ limit })
  const selectEq = vi.fn().mockReturnValue({ order })
  const select = vi.fn().mockReturnValue({ eq: selectEq })

  const insertSingle = vi.fn().mockResolvedValue({
    data: opts.insertResult.data,
    error: opts.insertResult.error ?? null,
  })
  const insertSelect = vi.fn().mockReturnValue({ single: insertSingle })
  const insert = vi.fn().mockReturnValue({ select: insertSelect })

  return {
    client: {
      from: vi.fn().mockReturnValue({ update, select, insert }),
    },
    spies: { update, select, insert, updateEqLensId, updateEqIsCurrent },
  }
}

describe('insertLensVersion', () => {
  it('marks prior is_current versions stale before inserting', async () => {
    const { client, spies } = makeLensVersionMock({
      maxVersionRow: { version_number: 3 },
      insertResult: {
        data: { id: VERSION_ID, version_number: 4, json_payload: { foo: 'bar' } },
      },
    })

    await insertLensVersion(client as never, {
      lensId: LENS_ID,
      jsonPayload: { foo: 'bar' },
      createdByUserId: STAFF_USER_ID,
      lensType: 'sample',
    })

    expect(spies.update).toHaveBeenCalledWith({ is_current: false })
    expect(spies.updateEqLensId).toHaveBeenCalledWith('lens_id', LENS_ID)
    expect(spies.updateEqIsCurrent).toHaveBeenCalledWith('is_current', true)
  })

  it('inserts with version_number = MAX + 1 when prior versions exist', async () => {
    const { client, spies } = makeLensVersionMock({
      maxVersionRow: { version_number: 7 },
      insertResult: {
        data: { id: VERSION_ID, version_number: 8, json_payload: { foo: 'bar' } },
      },
    })

    const result = await insertLensVersion(client as never, {
      lensId: LENS_ID,
      jsonPayload: { foo: 'bar' },
      createdByUserId: STAFF_USER_ID,
      lensType: 'master',
    })

    expect(spies.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        lens_id: LENS_ID,
        version_number: 8,
        is_current: true,
        is_definitive: false,
        created_by: STAFF_USER_ID,
        lens_type: 'master',
        json_payload: { foo: 'bar' },
      })
    )
    expect(result.versionNumber).toBe(8)
    expect(result.versionId).toBe(VERSION_ID)
  })

  it('starts at version_number = 1 when no prior versions exist', async () => {
    const { client, spies } = makeLensVersionMock({
      maxVersionRow: null,
      insertResult: {
        data: { id: VERSION_ID, version_number: 1, json_payload: {} },
      },
    })

    await insertLensVersion(client as never, {
      lensId: LENS_ID,
      jsonPayload: {},
      createdByUserId: STAFF_USER_ID,
      lensType: 'sample',
    })

    expect(spies.insert).toHaveBeenCalledWith(
      expect.objectContaining({ version_number: 1 })
    )
  })

  it('throws when the stale-versions UPDATE fails', async () => {
    const { client } = makeLensVersionMock({
      updateError: { message: 'rls violation' },
      insertResult: { data: null },
    })

    await expect(
      insertLensVersion(client as never, {
        lensId: LENS_ID,
        jsonPayload: {},
        createdByUserId: STAFF_USER_ID,
        lensType: 'sample',
      })
    ).rejects.toThrow(/mark prior lens versions stale/)
  })

  it('throws when the INSERT fails', async () => {
    const { client } = makeLensVersionMock({
      maxVersionRow: { version_number: 1 },
      insertResult: {
        data: null,
        error: { message: 'duplicate version_number' },
      },
    })

    await expect(
      insertLensVersion(client as never, {
        lensId: LENS_ID,
        jsonPayload: {},
        createdByUserId: STAFF_USER_ID,
        lensType: 'sample',
      })
    ).rejects.toThrow(/duplicate version_number/)
  })
})

// ────────────────────────────────────────────────────────────
// getCurrentLensVersion
// ────────────────────────────────────────────────────────────

describe('getCurrentLensVersion', () => {
  it('returns null when the lens does not exist for the (workspace, type)', async () => {
    const maybeSingleLens = vi
      .fn()
      .mockResolvedValue({ data: null, error: null })
    const isLens = vi.fn().mockReturnValue({ maybeSingle: maybeSingleLens })
    const eq2Lens = vi.fn().mockReturnValue({ is: isLens })
    const eq1Lens = vi.fn().mockReturnValue({ eq: eq2Lens })
    const selectLens = vi.fn().mockReturnValue({ eq: eq1Lens })

    const client = { from: vi.fn().mockReturnValue({ select: selectLens }) }

    const result = await getCurrentLensVersion(client as never, {
      workspaceId: WORKSPACE_ID,
      lensType: 'sample',
    })

    expect(result).toBeNull()
  })

  it('returns null when the lens exists but has no current version', async () => {
    const maybeSingleLens = vi
      .fn()
      .mockResolvedValue({ data: { id: LENS_ID }, error: null })
    const isLens = vi.fn().mockReturnValue({ maybeSingle: maybeSingleLens })
    const eq2Lens = vi.fn().mockReturnValue({ is: isLens })
    const eq1Lens = vi.fn().mockReturnValue({ eq: eq2Lens })
    const selectLens = vi.fn().mockReturnValue({ eq: eq1Lens })

    const maybeSingleVer = vi
      .fn()
      .mockResolvedValue({ data: null, error: null })
    const eq2Ver = vi.fn().mockReturnValue({ maybeSingle: maybeSingleVer })
    const eq1Ver = vi.fn().mockReturnValue({ eq: eq2Ver })
    const selectVer = vi.fn().mockReturnValue({ eq: eq1Ver })

    const client = {
      from: vi
        .fn()
        .mockReturnValueOnce({ select: selectLens })
        .mockReturnValueOnce({ select: selectVer }),
    }

    const result = await getCurrentLensVersion(client as never, {
      workspaceId: WORKSPACE_ID,
      lensType: 'master',
    })

    expect(result).toBeNull()
  })

  it('returns the current version with full payload when both exist', async () => {
    const payload = { master_lens_md: '# Master', other: true }

    const maybeSingleLens = vi
      .fn()
      .mockResolvedValue({ data: { id: LENS_ID }, error: null })
    const isLens = vi.fn().mockReturnValue({ maybeSingle: maybeSingleLens })
    const eq2Lens = vi.fn().mockReturnValue({ is: isLens })
    const eq1Lens = vi.fn().mockReturnValue({ eq: eq2Lens })
    const selectLens = vi.fn().mockReturnValue({ eq: eq1Lens })

    const maybeSingleVer = vi.fn().mockResolvedValue({
      data: {
        id: VERSION_ID,
        version_number: 5,
        json_payload: payload,
      },
      error: null,
    })
    const eq2Ver = vi.fn().mockReturnValue({ maybeSingle: maybeSingleVer })
    const eq1Ver = vi.fn().mockReturnValue({ eq: eq2Ver })
    const selectVer = vi.fn().mockReturnValue({ eq: eq1Ver })

    const client = {
      from: vi
        .fn()
        .mockReturnValueOnce({ select: selectLens })
        .mockReturnValueOnce({ select: selectVer }),
    }

    const result = await getCurrentLensVersion(client as never, {
      workspaceId: WORKSPACE_ID,
      lensType: 'master',
    })

    expect(result).toEqual({
      lensId: LENS_ID,
      versionId: VERSION_ID,
      versionNumber: 5,
      jsonPayload: payload,
    })
  })
})

// ────────────────────────────────────────────────────────────
// getMasterLensMarkdown
// ────────────────────────────────────────────────────────────

describe('getMasterLensMarkdown', () => {
  it('returns null for a non-master version', () => {
    expect(
      getMasterLensMarkdown({
        lens_type: 'sample',
        json_payload: { master_lens_md: '# Hi' },
      })
    ).toBeNull()
  })

  it('returns null when json_payload is missing', () => {
    expect(getMasterLensMarkdown({ lens_type: 'master' })).toBeNull()
  })

  it('returns null when json_payload is not an object', () => {
    expect(
      getMasterLensMarkdown({ lens_type: 'master', json_payload: 'oops' })
    ).toBeNull()
  })

  it('returns null when master_lens_md is missing from payload', () => {
    expect(
      getMasterLensMarkdown({
        lens_type: 'master',
        json_payload: { other: 'field' },
      })
    ).toBeNull()
  })

  it('returns null when master_lens_md is an empty string', () => {
    expect(
      getMasterLensMarkdown({
        lens_type: 'master',
        json_payload: { master_lens_md: '' },
      })
    ).toBeNull()
  })

  it('returns the markdown string when lens_type=master and payload has master_lens_md', () => {
    expect(
      getMasterLensMarkdown({
        lens_type: 'master',
        json_payload: { master_lens_md: '# Master Lens content' },
      })
    ).toBe('# Master Lens content')
  })
})
