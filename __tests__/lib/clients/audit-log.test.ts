/**
 * Tests for `src/lib/clients/audit-log.ts` (U5).
 *
 * `writePatchAuditEntries` is a pure diff-then-INSERT helper:
 *   - inspects `oldRow` vs `newRow` on the three protected fields
 *     (`am_user_id`, `editorial_owner_name`, `next_refresh_due`)
 *   - INSERTs one `client_workspace_audit_log` row per changed field
 *   - swallows DB errors (best-effort: the primary UPDATE already succeeded)
 *
 * We mock the Supabase client at the call-chain level — same pattern as
 * `lens-persistence.test.ts`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { writePatchAuditEntries, writeAuditLog } from '@/lib/clients/audit-log'

const WORKSPACE_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const STAFF_USER_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const STAFF_A = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
const STAFF_B = 'dddddddd-dddd-dddd-dddd-dddddddddddd'

beforeEach(() => {
  vi.clearAllMocks()
})

/**
 * Build a minimal mock for `.from('client_workspace_audit_log').insert(rows, opts)`.
 * The insert call returns `{ error, count }` directly (no `.select().single()`
 * chain because `writePatchAuditEntries` doesn't read the inserted rows back).
 */
function makeAuditMock(opts: {
  error?: unknown
  count?: number | null
} = {}) {
  const insert = vi.fn().mockResolvedValue({
    error: opts.error ?? null,
    count: opts.count ?? null,
  })
  return {
    client: { from: vi.fn().mockReturnValue({ insert }) },
    spies: { insert },
  }
}

describe('writePatchAuditEntries', () => {
  it('returns written: 0 and skips INSERT when no protected fields changed', async () => {
    const { client, spies } = makeAuditMock()

    const result = await writePatchAuditEntries(client as never, {
      workspaceId: WORKSPACE_ID,
      oldRow: {
        am_user_id: STAFF_A,
        editorial_owner_name: 'Alice',
        next_refresh_due: '2026-06-01',
      },
      newRow: {
        am_user_id: STAFF_A,
        editorial_owner_name: 'Alice',
        next_refresh_due: '2026-06-01',
      },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ written: 0 })
    expect(spies.insert).not.toHaveBeenCalled()
  })

  it('writes one audit row when am_user_id changes', async () => {
    const { client, spies } = makeAuditMock({ count: 1 })

    const result = await writePatchAuditEntries(client as never, {
      workspaceId: WORKSPACE_ID,
      oldRow: { am_user_id: STAFF_A },
      newRow: { am_user_id: STAFF_B },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ written: 1 })
    expect(client.from).toHaveBeenCalledWith('client_workspace_audit_log')
    expect(spies.insert).toHaveBeenCalledTimes(1)
    expect(spies.insert).toHaveBeenCalledWith(
      [
        {
          client_workspace_id: WORKSPACE_ID,
          field: 'am_user_id',
          old_value: STAFF_A,
          new_value: STAFF_B,
          changed_by: STAFF_USER_ID,
        },
      ],
      { count: 'exact' }
    )
  })

  it('writes two audit rows when two protected fields change in one PATCH', async () => {
    const { client, spies } = makeAuditMock({ count: 2 })

    const result = await writePatchAuditEntries(client as never, {
      workspaceId: WORKSPACE_ID,
      oldRow: {
        am_user_id: STAFF_A,
        editorial_owner_name: 'Alice',
        next_refresh_due: '2026-06-01',
      },
      newRow: {
        am_user_id: STAFF_B,
        editorial_owner_name: 'Bob',
        next_refresh_due: '2026-06-01',
      },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ written: 2 })
    const insertArg = spies.insert.mock.calls[0][0] as Array<{ field: string }>
    expect(insertArg).toHaveLength(2)
    const fields = insertArg.map(r => r.field).sort()
    expect(fields).toEqual(['am_user_id', 'editorial_owner_name'])
  })

  it('writes an audit row when a field transitions from null to a value', async () => {
    const { client, spies } = makeAuditMock({ count: 1 })

    const result = await writePatchAuditEntries(client as never, {
      workspaceId: WORKSPACE_ID,
      oldRow: { editorial_owner_name: null },
      newRow: { editorial_owner_name: 'Alice' },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ written: 1 })
    expect(spies.insert).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          field: 'editorial_owner_name',
          old_value: null,
          new_value: 'Alice',
        }),
      ],
      { count: 'exact' }
    )
  })

  it('writes a row for a RENAME — ENG-266 added `name` to the protected set', async () => {
    // Renames were unlogged for as long as the column existed, which cost nothing while no UI could
    // perform one. Requires 20260809_extend_audit_log_for_workspace_rename.sql: this emitter is
    // best-effort, so without the widened CHECK the rename succeeds and its record is dropped.
    const { client, spies } = makeAuditMock()

    const result = await writePatchAuditEntries(client as never, {
      workspaceId: WORKSPACE_ID,
      oldRow: { name: 'Acme' },
      newRow: { name: 'Acme Media' },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ written: 1 })
    expect(spies.insert).toHaveBeenCalledTimes(1)
    expect(spies.insert.mock.calls[0][0]).toMatchObject([
      { field: 'name', old_value: 'Acme', new_value: 'Acme Media' },
    ])
  })

  it('writes a row for a TEST-FLAG flip — ENG-436 added `is_test` to the protected set', async () => {
    // Same shape as the rename above, and the same trap: requires
    // 20260828_extend_audit_log_for_test_flag.sql, or the CHECK rejects the INSERT and this
    // best-effort emitter drops the record while the flip succeeds.
    const { client, spies } = makeAuditMock()

    const result = await writePatchAuditEntries(client as never, {
      workspaceId: WORKSPACE_ID,
      oldRow: { is_test: false },
      newRow: { is_test: true },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ written: 1 })
    expect(spies.insert.mock.calls[0][0]).toMatchObject([
      { field: 'is_test', old_value: false, new_value: true },
    ])
  })

  it('writes a row for an UNFLAG, where the new value is the falsy one', async () => {
    // `false ?? null` is `false`, not null — so unflagging is a real diff, not a no-op. This is the
    // direction staff use to correct the migration's name-based pre-flagging, so it must be logged.
    const { client, spies } = makeAuditMock()

    const result = await writePatchAuditEntries(client as never, {
      workspaceId: WORKSPACE_ID,
      oldRow: { is_test: true },
      newRow: { is_test: false },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ written: 1 })
    expect(spies.insert.mock.calls[0][0]).toMatchObject([
      { field: 'is_test', old_value: true, new_value: false },
    ])
  })

  it('does NOT write rows for changes to non-protected fields', async () => {
    const { client, spies } = makeAuditMock()

    const result = await writePatchAuditEntries(client as never, {
      workspaceId: WORKSPACE_ID,
      // ENG-266 moved `name` INTO the protected set, so this case now uses `slug` — a real column
      // that is deliberately not audited (it is pinned at creation and nothing routes on it). Added
      // via cast, as `name` was, to prove the helper ignores fields outside PatchableRow.
      oldRow: { am_user_id: STAFF_A, ...(({ slug: 'old-slug' }) as object) } as never,
      newRow: { am_user_id: STAFF_A, ...(({ slug: 'new-slug' }) as object) } as never,
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ written: 0 })
    expect(spies.insert).not.toHaveBeenCalled()
  })

  it('returns written: 0 + structured error on DB error without throwing', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = makeAuditMock({
      error: { message: 'rls violation', code: '42501' },
    })

    const result = await writePatchAuditEntries(client as never, {
      workspaceId: WORKSPACE_ID,
      oldRow: { am_user_id: STAFF_A },
      newRow: { am_user_id: STAFF_B },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ written: 0, error: 'rls violation' })
    // Structured log so ops can grep/alert by prefix.
    expect(consoleSpy).toHaveBeenCalledWith(
      '[audit-log] failed to write patch audit rows',
      expect.objectContaining({
        client_workspace_id: WORKSPACE_ID,
        fields: ['am_user_id'],
        error: 'rls violation',
      }),
    )
    consoleSpy.mockRestore()
  })

  it('falls back to row count when insert returns null count', async () => {
    // count: null is what Supabase returns when the caller forgets the
    // `count: 'exact'` option, or in some PostgREST configs. Use rows.length.
    const { client } = makeAuditMock({ count: null })

    const result = await writePatchAuditEntries(client as never, {
      workspaceId: WORKSPACE_ID,
      oldRow: { am_user_id: STAFF_A, next_refresh_due: '2026-06-01' },
      newRow: { am_user_id: STAFF_B, next_refresh_due: '2026-07-01' },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ written: 2 })
  })
})

describe('writeAuditLog (generic single-row helper, U3+)', () => {
  it('inserts a single row with the given field/old/new/changed_by', async () => {
    const insert = vi.fn().mockResolvedValue({ error: null })
    const client = { from: vi.fn().mockReturnValue({ insert }) }

    const result = await writeAuditLog(client as never, {
      workspaceId: WORKSPACE_ID,
      field: 'editorial_guideline_generated',
      oldValue: null,
      newValue: { version_id: 'v1', version_number: 1 },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ written: true })
    expect(client.from).toHaveBeenCalledWith('client_workspace_audit_log')
    expect(insert).toHaveBeenCalledWith({
      client_workspace_id: WORKSPACE_ID,
      field: 'editorial_guideline_generated',
      old_value: null,
      new_value: { version_id: 'v1', version_number: 1 },
      changed_by: STAFF_USER_ID,
    })
  })

  it('accepts all three new editorial_guideline_* field values', async () => {
    const insert = vi.fn().mockResolvedValue({ error: null })
    const client = { from: vi.fn().mockReturnValue({ insert }) }

    for (const field of [
      'editorial_guideline_generated',
      'editorial_guideline_approved',
      'editorial_guideline_rolled_back',
    ] as const) {
      const r = await writeAuditLog(client as never, {
        workspaceId: WORKSPACE_ID,
        field,
        oldValue: null,
        newValue: null,
        changedByUserId: STAFF_USER_ID,
      })
      expect(r).toEqual({ written: true })
    }
    expect(insert).toHaveBeenCalledTimes(3)
  })

  it('returns written: false + structured error on DB error without throwing', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const insert = vi
      .fn()
      .mockResolvedValue({ error: { message: 'rls violation', code: '42501' } })
    const client = { from: vi.fn().mockReturnValue({ insert }) }

    const result = await writeAuditLog(client as never, {
      workspaceId: WORKSPACE_ID,
      field: 'editorial_guideline_approved',
      oldValue: null,
      newValue: null,
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ written: false, error: 'rls violation' })
    // C-008: structured log with field + workspace + error message so
    // operators can filter/alert on audit drops.
    expect(consoleSpy).toHaveBeenCalledWith(
      '[audit-log] failed to write audit row',
      expect.objectContaining({
        field: 'editorial_guideline_approved',
        client_workspace_id: WORKSPACE_ID,
        error: 'rls violation',
      }),
    )
    consoleSpy.mockRestore()
  })
})
