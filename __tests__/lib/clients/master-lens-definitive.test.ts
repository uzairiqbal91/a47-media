/**
 * Tests for `src/lib/clients/master-lens-definitive.ts` (U7).
 *
 * The atomic flip lives in the `promote_master_to_definitive` Postgres
 * function (migration `20260511_create_promote_master_to_definitive_fn.sql`).
 * The JS helper is a thin wrapper around `client.rpc(...)` — these tests
 * lock in the result-mapping contract.
 *
 * AE5 verbatim: Definitive on March 1 by Sarah; re-gen on April 15 creates
 * new draft (version_number incremented), Definitive flag cleared, prior
 * Definitive preserved in history, lens_id pointer updated. That AE is
 * covered as a contract test against the function's `status` outputs — the
 * SQL-side state mutations are gated by the `requires Supabase test DB`
 * scenario in `schema.test.ts`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { markMasterDefinitive } from '@/lib/clients/master-lens-definitive'

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const LENS_ID = '22222222-2222-2222-2222-222222222222'
const TARGET_VERSION_ID = '33333333-3333-3333-3333-333333333333'
const PREVIOUS_DEFINITIVE_ID = '99999999-9999-9999-9999-999999999999'
const USER_ID = '55555555-5555-5555-5555-555555555555'

/**
 * U9a: the helper no longer only calls `rpc`. On a promotion that reached `ok` or
 * `already_definitive` it also reads `lenses` (to DERIVE the workspace — never taking it from the
 * caller, per AE6) and CAS-updates `client_workspaces`. A client stubbing `rpc` alone now throws,
 * so `from` is stubbed here too.
 *
 * The unlock behaviour itself is covered in `__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts`;
 * this file keeps its original job — locking in the result-mapping contract — and additionally
 * asserts that every variant carries an `unlock` outcome.
 */
function buildClient(rpcResult: {
  data?: unknown
  error?: { message: string } | null
}) {
  const rpc = vi.fn().mockResolvedValue({
    data: rpcResult.data ?? null,
    error: rpcResult.error ?? null,
  })
  const from = vi.fn().mockImplementation((table: string) => {
    if (table === 'lenses') {
      // Chainable: the lens read applies `.select().eq().is().maybeSingle()`. The archived_at
      // convention itself is asserted in `unlock-gate-moves-to-lens.test.ts`; here the chain only
      // has to resolve so the result-mapping contract below stays the subject of the test.
      const builder: Record<string, unknown> = {}
      builder.select = () => builder
      builder.eq = () => builder
      builder.is = () => builder
      builder.maybeSingle = () =>
        Promise.resolve({
          data: { client_workspace_id: WORKSPACE_ID, lens_type: 'master' },
          error: null,
        })
      return builder
    }
    if (table === 'client_workspaces') {
      const builder: Record<string, unknown> = {}
      builder.update = () => builder
      builder.eq = () => builder
      builder.select = () => Promise.resolve({ data: [{ id: WORKSPACE_ID }], error: null })
      return builder
    }
    throw new Error(`unexpected table ${table}`)
  })
  return {
    client: { rpc, from } as never,
    spies: { rpc, from },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('markMasterDefinitive', () => {
  it('returns ok with version + AM info when the function reports ok', async () => {
    const { client, spies } = buildClient({
      data: [
        {
          status: 'ok',
          definitive_version_id: TARGET_VERSION_ID,
          definitive_at: '2026-05-11T12:00:00Z',
          am_name: 'Sarah',
          previous_definitive_version_id: PREVIOUS_DEFINITIVE_ID,
        },
      ],
    })

    const result = await markMasterDefinitive(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      targetVersionId: TARGET_VERSION_ID,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({
      status: 'ok',
      definitiveVersionId: TARGET_VERSION_ID,
      definitiveAt: '2026-05-11T12:00:00Z',
      amName: 'Sarah',
      // U9a: every variant carries an unlock outcome; the mock lens resolves to a workspace.
      unlock: 'unlocked',
    })

    expect(spies.rpc).toHaveBeenCalledWith('promote_master_to_definitive', {
      p_lens_id: LENS_ID,
      p_version_id: TARGET_VERSION_ID,
      p_user_id: USER_ID,
    })
  })

  it('handles a non-array data row (PostgREST sometimes flattens single rows)', async () => {
    const { client } = buildClient({
      data: {
        status: 'ok',
        definitive_version_id: TARGET_VERSION_ID,
        definitive_at: '2026-05-11T12:00:00Z',
        am_name: 'Sarah',
        previous_definitive_version_id: null,
      },
    })

    const result = await markMasterDefinitive(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      targetVersionId: TARGET_VERSION_ID,
      changedByUserId: USER_ID,
    })

    expect(result.status).toBe('ok')
  })

  it('returns not_found when the function reports not_found', async () => {
    const { client } = buildClient({
      data: [
        {
          status: 'not_found',
          definitive_version_id: null,
          definitive_at: null,
          am_name: null,
          previous_definitive_version_id: null,
        },
      ],
    })

    const result = await markMasterDefinitive(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      targetVersionId: TARGET_VERSION_ID,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'not_found', unlock: 'not_applicable' })
  })

  it('returns stale when the target version is no longer current', async () => {
    const { client } = buildClient({
      data: [
        {
          status: 'stale',
          definitive_version_id: null,
          definitive_at: null,
          am_name: null,
          previous_definitive_version_id: null,
        },
      ],
    })

    const result = await markMasterDefinitive(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      targetVersionId: TARGET_VERSION_ID,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'stale', unlock: 'not_applicable' })
  })

  it('returns no_am when the workspace has am_user_id IS NULL (U6 AM-required gate)', async () => {
    // U6: the SQL function now returns status='no_am' when the parent
    // client_workspaces row has am_user_id IS NULL. The helper must map
    // this to `{ status: 'no_am' }` so the route can respond 400 with a
    // clear "assign an AM first" message.
    const { client } = buildClient({
      data: [
        {
          status: 'no_am',
          definitive_version_id: null,
          definitive_at: null,
          am_name: null,
          previous_definitive_version_id: null,
        },
      ],
    })

    const result = await markMasterDefinitive(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      targetVersionId: TARGET_VERSION_ID,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'no_am', unlock: 'not_applicable' })
  })

  it('returns already_definitive when the target is already promoted', async () => {
    const { client } = buildClient({
      data: [
        {
          status: 'already_definitive',
          definitive_version_id: TARGET_VERSION_ID,
          definitive_at: null,
          am_name: 'Sarah',
          previous_definitive_version_id: TARGET_VERSION_ID,
        },
      ],
    })

    const result = await markMasterDefinitive(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      targetVersionId: TARGET_VERSION_ID,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({
      status: 'already_definitive',
      definitiveVersionId: TARGET_VERSION_ID,
      amName: 'Sarah',
      unlock: 'unlocked',
    })
  })

  it('throws when the rpc returns an error', async () => {
    const { client } = buildClient({
      error: { message: 'unique violation' },
    })

    await expect(
      markMasterDefinitive(client, {
        workspaceId: WORKSPACE_ID,
        lensId: LENS_ID,
        targetVersionId: TARGET_VERSION_ID,
        changedByUserId: USER_ID,
      })
    ).rejects.toThrow(/promote_master_to_definitive failed/)
  })

  it('throws when the rpc returns no row at all', async () => {
    const { client } = buildClient({ data: [] })

    await expect(
      markMasterDefinitive(client, {
        workspaceId: WORKSPACE_ID,
        lensId: LENS_ID,
        targetVersionId: TARGET_VERSION_ID,
        changedByUserId: USER_ID,
      })
    ).rejects.toThrow(/returned no row/)
  })
})
