/**
 * Tests for `src/lib/clients/client-crud.ts` (U5).
 *
 * Three helpers under test:
 *   - computeLensStatus  (pure function — straightforward unit tests)
 *   - listClientWorkspaces (3-step fetch: workspaces → publishers → versions)
 *   - patchClientWorkspace (read → CAS UPDATE → audit; discriminated result)
 *
 * Supabase mocks follow the same call-chain pattern as
 * `lens-persistence.test.ts`. Each `.from(table)` call returns a chain tuned
 * for that table's query shape.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock the audit-log helper so patchClientWorkspace tests can assert on it
// without exercising the real chain.
// Only the WRITER is stubbed. `PROTECTED_FIELDS` comes through from the real module on purpose:
// the hardcoded copy that used to live here had gone stale (it was missing `name` and `is_test`),
// which would make the set-level assertion below compare this call site against a list that agrees
// with it by construction — a test that can never fail.
vi.mock('@/lib/clients/audit-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/clients/audit-log')>()),
  writePatchAuditEntries: vi.fn().mockResolvedValue({ written: 0 }),
}))

import {
  computeLensStatus,
  listClientWorkspaces,
  loadCurrentEditorialGuideline,
  patchClientWorkspace,
} from '@/lib/clients/client-crud'
import { writePatchAuditEntries, PROTECTED_FIELDS } from '@/lib/clients/audit-log'

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const WORKSPACE_ID_2 = '22222222-2222-2222-2222-222222222222'
const STAFF_USER_ID = '33333333-3333-3333-3333-333333333333'
const STAFF_A = '44444444-4444-4444-4444-444444444444'
const STAFF_B = '55555555-5555-5555-5555-555555555555'
const LENS_ID = '66666666-6666-6666-6666-666666666666'

beforeEach(() => {
  vi.clearAllMocks()
})

// ────────────────────────────────────────────────────────────
// computeLensStatus
// ────────────────────────────────────────────────────────────

describe('computeLensStatus', () => {
  it('returns "none" when workspace has no lens', () => {
    expect(computeLensStatus({ lens_id: null }, false)).toBe('none')
    expect(computeLensStatus({ lens_id: null }, true)).toBe('none')
  })

  it('returns "draft" when workspace has a lens but no Definitive master version', () => {
    expect(computeLensStatus({ lens_id: LENS_ID }, false)).toBe('draft')
  })

  it('returns "definitive" when workspace has a Definitive master version', () => {
    expect(computeLensStatus({ lens_id: LENS_ID }, true)).toBe('definitive')
  })
})

// ────────────────────────────────────────────────────────────
// listClientWorkspaces
// ────────────────────────────────────────────────────────────

/**
 * Build a 3-table mock for listClientWorkspaces:
 *   1. client_workspaces → SELECT … .is('archived_at', null)
 *   2. publishers        → SELECT … .in('id', [...])
 *   3. lens_versions     → SELECT lens_id .in('lens_id', [...]) .eq … .eq …
 */
function makeListMock(opts: {
  workspaces: Array<Record<string, unknown>>
  publishers?: Array<{ id: string; name: string | null; display_name: string | null }>
  definitiveLensIds?: string[]
  workspaceError?: unknown
  publishersError?: unknown
  versionsError?: unknown
}) {
  // 1. client_workspaces: .from(...).select(...).is('archived_at', null) → returns rows
  const wsIs = vi.fn().mockResolvedValue({
    data: opts.workspaces,
    error: opts.workspaceError ?? null,
  })
  const wsSelect = vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ is: wsIs }) })

  // 2. publishers: .from(...).select(...).in('id', [...]) → returns rows
  const pubIn = vi.fn().mockResolvedValue({
    data: opts.publishers ?? [],
    error: opts.publishersError ?? null,
  })
  const pubSelect = vi.fn().mockReturnValue({ in: pubIn })

  // 3. lens_versions: chain ends in three .eq() calls — the last one resolves.
  // .from(...).select(...).in(...).eq(...).eq(...).eq(...)
  const versionRows = (opts.definitiveLensIds ?? []).map(id => ({ lens_id: id }))
  const lvEq3 = vi.fn().mockResolvedValue({
    data: versionRows,
    error: opts.versionsError ?? null,
  })
  const lvEq2 = vi.fn().mockReturnValue({ eq: lvEq3 })
  const lvEq1 = vi.fn().mockReturnValue({ eq: lvEq2 })
  const lvIn = vi.fn().mockReturnValue({ eq: lvEq1 })
  const lvSelect = vi.fn().mockReturnValue({ in: lvIn })

  const from = vi.fn((table: string) => {
    if (table === 'client_workspaces') return { select: wsSelect }
    if (table === 'publishers') return { select: pubSelect }
    if (table === 'lens_versions') return { select: lvSelect }
    throw new Error(`Unexpected .from(${table}) in test mock`)
  })

  return {
    client: { from },
    spies: { wsSelect, pubIn, lvIn, lvEq1, lvEq2, lvEq3 },
  }
}

describe('listClientWorkspaces', () => {
  it('returns [] when there are no workspaces (and skips publisher/version lookups)', async () => {
    const { client, spies } = makeListMock({ workspaces: [] })

    const result = await listClientWorkspaces(client as never)

    expect(result).toEqual([])
    expect(spies.pubIn).not.toHaveBeenCalled()
    expect(spies.lvIn).not.toHaveBeenCalled()
  })

  it('ENG-2109: leaves brands made in chat out of the client list', async () => {
    const { client } = makeListMock({
      workspaces: [{
        id: WORKSPACE_ID, name: 'Kettle', slug: 'kettle', am_user_id: null, lens_id: null, next_refresh_due: null,
        updated_at: '2026-05-01T00:00:00Z', updated_by: null, version: 1, archived_at: null, origin: 'chat',
      }],
    })
    await expect(listClientWorkspaces(client as never)).resolves.toEqual([])
  })

  it('resolves AM + updated_by display names from publishers', async () => {
    const { client } = makeListMock({
      workspaces: [
        {
          id: WORKSPACE_ID,
          name: 'Acme',
          slug: 'acme',
          am_user_id: STAFF_A,
          lens_id: null,
          next_refresh_due: null,
          updated_at: '2026-05-01T00:00:00Z',
          updated_by: STAFF_B,
          version: 1,
          archived_at: null,
        },
      ],
      publishers: [
        { id: STAFF_A, name: 'Alice', display_name: null },
        { id: STAFF_B, name: 'Bob', display_name: 'Bob Display' },
      ],
    })

    const result = await listClientWorkspaces(client as never)

    expect(result).toHaveLength(1)
    expect(result[0].am_name).toBe('Alice')
    expect(result[0].last_edited_by_name).toBe('Bob Display')
  })

  it('returns lens_status correctly for none / draft / definitive', async () => {
    const { client } = makeListMock({
      workspaces: [
        {
          id: WORKSPACE_ID,
          name: 'NoLens',
          slug: 'no-lens',
          am_user_id: null,
          lens_id: null,
          next_refresh_due: null,
          updated_at: '2026-05-01T00:00:00Z',
          updated_by: null,
          version: 1,
          archived_at: null,
        },
        {
          id: WORKSPACE_ID_2,
          name: 'DraftLens',
          slug: 'draft',
          am_user_id: null,
          lens_id: LENS_ID,
          next_refresh_due: null,
          updated_at: '2026-05-01T00:00:00Z',
          updated_by: null,
          version: 1,
          archived_at: null,
        },
      ],
      // No definitive master rows.
      definitiveLensIds: [],
    })

    const result = await listClientWorkspaces(client as never)
    const byName = Object.fromEntries(result.map(r => [r.name, r.lens_status]))
    expect(byName.NoLens).toBe('none')
    expect(byName.DraftLens).toBe('draft')
  })

  it('returns lens_status="definitive" when lens has a current definitive master version', async () => {
    const { client } = makeListMock({
      workspaces: [
        {
          id: WORKSPACE_ID,
          name: 'Acme',
          slug: 'acme',
          am_user_id: null,
          lens_id: LENS_ID,
          next_refresh_due: null,
          updated_at: '2026-05-01T00:00:00Z',
          updated_by: null,
          version: 1,
          archived_at: null,
        },
      ],
      definitiveLensIds: [LENS_ID],
    })

    const result = await listClientWorkspaces(client as never)
    expect(result[0].lens_status).toBe('definitive')
  })

  it('sorts overdue clients first, then by next_refresh_due ascending, nulls last', async () => {
    // Pin "today" to a deterministic date so tests don't drift.
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-05-15T00:00:00Z'))

    const baseRow = {
      am_user_id: null,
      lens_id: null,
      updated_at: '2026-05-01T00:00:00Z',
      updated_by: null,
      version: 1,
      archived_at: null,
    }

    const { client } = makeListMock({
      workspaces: [
        { ...baseRow, id: 'f', name: 'Future', slug: 'future', next_refresh_due: '2026-06-01' },
        { ...baseRow, id: 'n', name: 'Null', slug: 'null', next_refresh_due: null },
        { ...baseRow, id: 'o1', name: 'Overdue-Old', slug: 'o1', next_refresh_due: '2026-04-01' },
        { ...baseRow, id: 'o2', name: 'Overdue-Recent', slug: 'o2', next_refresh_due: '2026-05-10' },
      ],
    })

    const result = await listClientWorkspaces(client as never)
    expect(result.map(r => r.name)).toEqual([
      'Overdue-Old',     // overdue, oldest first
      'Overdue-Recent',  // overdue, more recent
      'Future',          // not overdue, earliest next_refresh_due
      'Null',            // null last
    ])

    vi.useRealTimers()
  })

  it('throws when the workspaces SELECT fails', async () => {
    const { client } = makeListMock({
      workspaces: [],
      workspaceError: { message: 'permission denied' },
    })
    await expect(listClientWorkspaces(client as never)).rejects.toThrow(
      /permission denied/
    )
  })
})

// ────────────────────────────────────────────────────────────
// patchClientWorkspace
// ────────────────────────────────────────────────────────────

/**
 * Build a mock for patchClientWorkspace. The function does:
 *   1. SELECT current row: .from('client_workspaces').select(...).eq('id', ...).is('archived_at', null).maybeSingle()
 *   2. CAS UPDATE: .from('client_workspaces').update(...).eq('id', ...).eq('version', ...).select(...).single()
 *   3. (on PGRST116 from #2) re-SELECT: .from('client_workspaces').select('version').eq('id', ...).maybeSingle()
 *
 * `from('client_workspaces')` is called 2x (success) or 3x (stale-after-CAS).
 * Return a fresh chain object per call so the order is deterministic.
 */
function makePatchMock(opts: {
  current: Record<string, unknown> | null
  currentError?: unknown
  updateResult?: { data?: Record<string, unknown> | null; error?: unknown }
  recheckVersion?: number | null
}) {
  // Step 1: SELECT current
  const currentMaybeSingle = vi.fn().mockResolvedValue({
    data: opts.current,
    error: opts.currentError ?? null,
  })
  const currentIs = vi.fn().mockReturnValue({ maybeSingle: currentMaybeSingle })
  const currentEq = vi.fn().mockReturnValue({ is: currentIs })
  const currentSelect = vi.fn().mockReturnValue({ eq: currentEq })

  // Step 2: CAS UPDATE
  const updateSingle = vi.fn().mockResolvedValue({
    data: opts.updateResult?.data ?? null,
    error: opts.updateResult?.error ?? null,
  })
  const updateSelect = vi.fn().mockReturnValue({ single: updateSingle })
  const updateEqVersion = vi.fn().mockReturnValue({ select: updateSelect })
  const updateEqId = vi.fn().mockReturnValue({ eq: updateEqVersion })
  const update = vi.fn().mockReturnValue({ eq: updateEqId })

  // Step 3: recheck (only used when step 2 returns PGRST116)
  const recheckMaybeSingle = vi.fn().mockResolvedValue({
    data:
      opts.recheckVersion !== undefined && opts.recheckVersion !== null
        ? { version: opts.recheckVersion }
        : null,
    error: null,
  })
  const recheckEq = vi.fn().mockReturnValue({ maybeSingle: recheckMaybeSingle })
  const recheckSelect = vi.fn().mockReturnValue({ eq: recheckEq })

  const fromCalls: string[] = []
  const from = vi.fn((table: string) => {
    fromCalls.push(table)
    if (table !== 'client_workspaces') {
      throw new Error(`Unexpected table ${table} in patch mock`)
    }
    // First call → SELECT current. Second call → UPDATE. Third call (rare) → recheck.
    const callIndex = fromCalls.length
    if (callIndex === 1) return { select: currentSelect, update, from }
    if (callIndex === 2) return { select: currentSelect, update, from }
    return { select: recheckSelect, update, from }
  })

  // The chain above is ambiguous because both SELECT and UPDATE share .from().
  // Simpler: expose a single chain that always has all three terminals.
  // We override `from` to always return the same object:
  const sharedChain = {
    select: vi.fn((cols?: string) => {
      // If the caller asked for just 'version' it's the recheck path.
      if (cols === 'version') return { eq: recheckEq }
      return { eq: currentEq }
    }),
    update,
  }
  const from2 = vi.fn((table: string) => {
    if (table !== 'client_workspaces') {
      throw new Error(`Unexpected table ${table} in patch mock`)
    }
    return sharedChain
  })

  return {
    client: { from: from2 },
    spies: { update, updateEqId, updateEqVersion, recheckMaybeSingle, currentMaybeSingle },
  }
}

describe('patchClientWorkspace', () => {
  it('returns "not_found" when the workspace does not exist', async () => {
    const { client } = makePatchMock({ current: null })

    const result = await patchClientWorkspace(client as never, {
      workspaceId: WORKSPACE_ID,
      expectedVersion: 1,
      updates: { name: 'Renamed' },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ status: 'not_found' })
  })

  it('returns "stale" when expected_version does not match current.version', async () => {
    const { client, spies } = makePatchMock({
      current: {
        id: WORKSPACE_ID,
        version: 5,
        am_user_id: null,
        editorial_owner_name: null,
        next_refresh_due: null,
      },
    })

    const result = await patchClientWorkspace(client as never, {
      workspaceId: WORKSPACE_ID,
      expectedVersion: 3,
      updates: { name: 'Renamed' },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ status: 'stale', currentVersion: 5 })
    expect(spies.update).not.toHaveBeenCalled()
  })

  it('returns "ok" on successful CAS UPDATE and stamps updated_by', async () => {
    const oldRow = {
      id: WORKSPACE_ID,
      version: 5,
      am_user_id: STAFF_A,
      editorial_owner_name: null,
      next_refresh_due: null,
    }
    const newRow = { ...oldRow, version: 6, name: 'Renamed' }

    const { client, spies } = makePatchMock({
      current: oldRow,
      updateResult: { data: newRow },
    })

    const result = await patchClientWorkspace(client as never, {
      workspaceId: WORKSPACE_ID,
      expectedVersion: 5,
      updates: { name: 'Renamed' },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect((result.workspace as { version: number }).version).toBe(6)
    }
    // Asserts CAS payload includes updated_by stamp
    expect(spies.update).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Renamed', updated_by: STAFF_USER_ID })
    )
    // CAS filtered by both id AND version
    expect(spies.updateEqId).toHaveBeenCalledWith('id', WORKSPACE_ID)
    expect(spies.updateEqVersion).toHaveBeenCalledWith('version', 5)
  })

  it('returns "stale" when CAS UPDATE returns PGRST116 (race after read)', async () => {
    const { client } = makePatchMock({
      current: {
        id: WORKSPACE_ID,
        version: 5,
        am_user_id: null,
        editorial_owner_name: null,
        next_refresh_due: null,
      },
      updateResult: {
        data: null,
        error: { code: 'PGRST116', message: 'No rows updated' },
      },
      recheckVersion: 6,
    })

    const result = await patchClientWorkspace(client as never, {
      workspaceId: WORKSPACE_ID,
      expectedVersion: 5,
      updates: { name: 'Renamed' },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ status: 'stale', currentVersion: 6 })
  })

  it('returns "slug_conflict" when CAS UPDATE returns 23505', async () => {
    const { client } = makePatchMock({
      current: {
        id: WORKSPACE_ID,
        version: 5,
        am_user_id: null,
        editorial_owner_name: null,
        next_refresh_due: null,
      },
      updateResult: {
        data: null,
        error: { code: '23505', message: 'duplicate key value' },
      },
    })

    const result = await patchClientWorkspace(client as never, {
      workspaceId: WORKSPACE_ID,
      expectedVersion: 5,
      updates: { slug: 'taken' },
      changedByUserId: STAFF_USER_ID,
    })

    expect(result).toEqual({ status: 'slug_conflict' })
  })

  it('writes audit entries when a protected field changes', async () => {
    const oldRow = {
      id: WORKSPACE_ID,
      version: 5,
      am_user_id: STAFF_A,
      editorial_owner_name: null,
      next_refresh_due: null,
    }
    const newRow = { ...oldRow, version: 6, am_user_id: STAFF_B }

    const { client } = makePatchMock({
      current: oldRow,
      updateResult: { data: newRow },
    })

    await patchClientWorkspace(client as never, {
      workspaceId: WORKSPACE_ID,
      expectedVersion: 5,
      updates: { am_user_id: STAFF_B },
      changedByUserId: STAFF_USER_ID,
    })

    expect(writePatchAuditEntries).toHaveBeenCalledTimes(1)
    expect(writePatchAuditEntries).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        workspaceId: WORKSPACE_ID,
        oldRow: expect.objectContaining({ am_user_id: STAFF_A }),
        newRow: expect.objectContaining({ am_user_id: STAFF_B }),
        changedByUserId: STAFF_USER_ID,
      })
    )
  })

  it('carries is_test into the audit diff when the test flag flips (ENG-436)', async () => {
    // The flag removes a client from the launchpad grid and every total on the page. Carrying it
    // into the diff is what turns that into a recorded act rather than a silent disappearance.
    const oldRow = {
      id: WORKSPACE_ID,
      version: 5,
      am_user_id: STAFF_A,
      editorial_owner_name: null,
      next_refresh_due: null,
      is_test: false,
    }
    const newRow = { ...oldRow, version: 6, is_test: true }

    const { client } = makePatchMock({
      current: oldRow,
      updateResult: { data: newRow },
    })

    await patchClientWorkspace(client as never, {
      workspaceId: WORKSPACE_ID,
      expectedVersion: 5,
      updates: { is_test: true },
      changedByUserId: STAFF_USER_ID,
    })

    expect(writePatchAuditEntries).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        oldRow: expect.objectContaining({ is_test: false }),
        newRow: expect.objectContaining({ is_test: true }),
      })
    )
  })

  it('still calls audit writer on non-protected change (writer no-ops internally)', async () => {
    // The helper always calls writePatchAuditEntries — audit-log.ts itself is
    // responsible for noticing nothing changed and returning written: 0.
    // This test guards against the route ever short-circuiting the call.
    //
    // Uses `slug` as the non-protected example. It used to use `name`, which was wrong and actively
    // harmful: `name` HAS been in PROTECTED_FIELDS since ENG-266, so this test asserted the correct
    // behaviour for a rename was "the writer no-ops" — encoding the very bug the test below fixes.
    const oldRow = {
      id: WORKSPACE_ID,
      version: 5,
      am_user_id: STAFF_A,
      editorial_owner_name: null,
      next_refresh_due: null,
      slug: 'acme',
    }
    const newRow = { ...oldRow, version: 6, slug: 'acme-media' }

    const { client } = makePatchMock({
      current: oldRow,
      updateResult: { data: newRow },
    })

    await patchClientWorkspace(client as never, {
      workspaceId: WORKSPACE_ID,
      expectedVersion: 5,
      updates: { slug: 'acme-media' },
      changedByUserId: STAFF_USER_ID,
    })

    expect(writePatchAuditEntries).toHaveBeenCalledTimes(1)
  })

  it('carries `name` into the audit diff so a RENAME is recorded (ENG-266 wiring gap)', async () => {
    // ENG-266 added `name` to PROTECTED_FIELDS and shipped a migration widening the audit CHECK to
    // admit it — and never added `name` to the literal this function hands the differ. The rename
    // dialog worked, the audit row never existed, and production held ZERO `name` rows for nineteen
    // days. Both halves are needed: the protected-field list AND this call site.
    const oldRow = {
      id: WORKSPACE_ID,
      version: 5,
      am_user_id: STAFF_A,
      editorial_owner_name: null,
      next_refresh_due: null,
      name: 'Acme',
    }
    const newRow = { ...oldRow, version: 6, name: 'Acme Media' }

    const { client } = makePatchMock({
      current: oldRow,
      updateResult: { data: newRow },
    })

    await patchClientWorkspace(client as never, {
      workspaceId: WORKSPACE_ID,
      expectedVersion: 5,
      updates: { name: 'Acme Media' },
      changedByUserId: STAFF_USER_ID,
    })

    expect(writePatchAuditEntries).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        oldRow: expect.objectContaining({ name: 'Acme' }),
        newRow: expect.objectContaining({ name: 'Acme Media' }),
      })
    )
  })

  it('hands the differ EVERY field the audit module protects', async () => {
    // The set-level assertion, and the one that would have caught ENG-266's gap on the day it
    // shipped. A per-field test only ever proves the field someone remembered to write a test for;
    // this one fails the moment PROTECTED_FIELDS grows and this call site does not.
    const oldRow = {
      id: WORKSPACE_ID,
      version: 5,
      am_user_id: STAFF_A,
      editorial_owner_name: null,
      next_refresh_due: null,
      name: 'Acme',
      is_test: false,
    }
    const newRow = { ...oldRow, version: 6, am_user_id: STAFF_B }

    const { client } = makePatchMock({
      current: oldRow,
      updateResult: { data: newRow },
    })

    await patchClientWorkspace(client as never, {
      workspaceId: WORKSPACE_ID,
      expectedVersion: 5,
      updates: { am_user_id: STAFF_B },
      changedByUserId: STAFF_USER_ID,
    })

    const call = vi.mocked(writePatchAuditEntries).mock.calls.at(-1)!
    const handed = call[1] as { oldRow: Record<string, unknown>; newRow: Record<string, unknown> }
    for (const field of PROTECTED_FIELDS) {
      expect(Object.keys(handed.oldRow), `oldRow is missing ${field}`).toContain(field)
      expect(Object.keys(handed.newRow), `newRow is missing ${field}`).toContain(field)
    }
  })
})

// ────────────────────────────────────────────────────────────
// loadCurrentEditorialGuideline (U8) — B7 / test-003
//
// The loader does two queries:
//   1. .from('editorial_guidelines').select('id')
//        .eq('client_workspace_id', X).is('archived_at', null).maybeSingle()
//   2. .from('editorial_guideline_versions').select('*')
//        .eq('editorial_guideline_id', X).order('version_number', desc)
//
// It returns:
//   - null when the parent row doesn't exist (AM hasn't run the seeder)
//   - { currentVersion: null, versionHistory: [] } when the parent exists
//     but no versions exist (rare race)
//   - { currentVersion: <is_current=true row>, versionHistory: rows-sorted-DESC }
//     when versions exist
// ────────────────────────────────────────────────────────────

function buildLoadGuidelineMock(opts: {
  parent: { id: string } | null
  parentError?: { message: string } | null
  versions?: Array<Record<string, unknown>>
  versionsError?: { message: string } | null
}) {
  // 1. editorial_guidelines parent — .select('id').eq(...).is(...).maybeSingle()
  const parentMaybeSingle = vi.fn().mockResolvedValue({
    data: opts.parent,
    error: opts.parentError ?? null,
  })
  const parentIs = vi
    .fn()
    .mockReturnValue({ maybeSingle: parentMaybeSingle })
  const parentEq = vi.fn().mockReturnValue({ is: parentIs })
  const parentSelect = vi.fn().mockReturnValue({ eq: parentEq })

  // 2. editorial_guideline_versions — .select('*').eq(...).order(...)
  // `.order` returns the awaited resolution directly (no .then needed).
  const versionsOrder = vi.fn().mockResolvedValue({
    data: opts.versions ?? [],
    error: opts.versionsError ?? null,
  })
  const versionsEq = vi.fn().mockReturnValue({ order: versionsOrder })
  const versionsSelect = vi.fn().mockReturnValue({ eq: versionsEq })

  const from = vi.fn((table: string) => {
    if (table === 'editorial_guidelines') return { select: parentSelect }
    if (table === 'editorial_guideline_versions')
      return { select: versionsSelect }
    throw new Error(`Unexpected .from(${table}) in load mock`)
  })

  return {
    client: { from } as never,
    spies: {
      from,
      parentEq,
      parentIs,
      versionsEq,
      versionsOrder,
    },
  }
}

const GUIDELINE_ID = '77777777-7777-7777-7777-777777777777'
const VERSION_ID_A = '88888888-8888-8888-8888-888888888888'
const VERSION_ID_B = '99999999-9999-9999-9999-999999999999'
const VERSION_ID_C = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

describe('loadCurrentEditorialGuideline (B7 / test-003)', () => {
  it('returns null when no editorial_guidelines parent exists for the workspace', async () => {
    const { client, spies } = buildLoadGuidelineMock({ parent: null })

    const result = await loadCurrentEditorialGuideline(WORKSPACE_ID, client)

    expect(result).toBeNull()
    // Parent lookup ran; versions lookup short-circuited.
    expect(spies.parentEq).toHaveBeenCalledWith(
      'client_workspace_id',
      WORKSPACE_ID,
    )
    expect(spies.parentIs).toHaveBeenCalledWith('archived_at', null)
    expect(spies.versionsEq).not.toHaveBeenCalled()
  })

  it('returns currentVersion=null + empty history when parent exists but no version rows', async () => {
    const { client, spies } = buildLoadGuidelineMock({
      parent: { id: GUIDELINE_ID },
      versions: [],
    })

    const result = await loadCurrentEditorialGuideline(WORKSPACE_ID, client)

    expect(result).not.toBeNull()
    expect(result?.guidelineId).toBe(GUIDELINE_ID)
    expect(result?.currentVersion).toBeNull()
    expect(result?.versionHistory).toEqual([])
    expect(spies.versionsEq).toHaveBeenCalledWith(
      'editorial_guideline_id',
      GUIDELINE_ID,
    )
    expect(spies.versionsOrder).toHaveBeenCalledWith('version_number', {
      ascending: false,
    })
  })

  it('returns the is_current=true row + full history sorted DESC by version_number', async () => {
    // The version_number ordering is enforced by the .order() call in the
    // SELECT; the mock returns rows already in DESC order to mirror what
    // PostgREST hands back. We assert the loader passes them through
    // verbatim and picks the is_current row correctly.
    const rowV3 = {
      id: VERSION_ID_C,
      editorial_guideline_id: GUIDELINE_ID,
      version_number: 3,
      version: 1,
      is_current: true,
      is_approved: false,
      json_payload: { schema_version: 1, sections: {} },
      created_at: '2026-05-11T00:00:00Z',
    }
    const rowV2 = {
      id: VERSION_ID_B,
      editorial_guideline_id: GUIDELINE_ID,
      version_number: 2,
      version: 4,
      is_current: false,
      is_approved: true,
      json_payload: { schema_version: 1, sections: {} },
      created_at: '2026-05-10T00:00:00Z',
    }
    const rowV1 = {
      id: VERSION_ID_A,
      editorial_guideline_id: GUIDELINE_ID,
      version_number: 1,
      version: 2,
      is_current: false,
      is_approved: false,
      json_payload: { schema_version: 1, sections: {} },
      created_at: '2026-05-09T00:00:00Z',
    }

    const { client } = buildLoadGuidelineMock({
      parent: { id: GUIDELINE_ID },
      versions: [rowV3, rowV2, rowV1],
    })

    const result = await loadCurrentEditorialGuideline(WORKSPACE_ID, client)

    expect(result).not.toBeNull()
    expect(result?.guidelineId).toBe(GUIDELINE_ID)
    // Picks the is_current=true row, regardless of position in the list.
    expect(result?.currentVersion?.id).toBe(VERSION_ID_C)
    expect(result?.currentVersion?.version_number).toBe(3)
    // Full history preserved in DESC order from the SELECT.
    expect(result?.versionHistory.map(r => r.version_number)).toEqual([3, 2, 1])
  })

  it('throws when the parent lookup errors (so the route returns a useful 500)', async () => {
    const { client } = buildLoadGuidelineMock({
      parent: null,
      parentError: { message: 'permission denied for relation editorial_guidelines' },
    })

    await expect(
      loadCurrentEditorialGuideline(WORKSPACE_ID, client),
    ).rejects.toThrow(/permission denied/)
  })

  it('throws when the versions SELECT errors', async () => {
    const { client } = buildLoadGuidelineMock({
      parent: { id: GUIDELINE_ID },
      versionsError: { message: 'connection refused' },
    })

    await expect(
      loadCurrentEditorialGuideline(WORKSPACE_ID, client),
    ).rejects.toThrow(/connection refused/)
  })
})
