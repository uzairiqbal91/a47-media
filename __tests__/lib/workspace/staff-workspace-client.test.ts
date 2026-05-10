/**
 * Tests for createStaffWorkspaceClient (U3).
 *
 * The helper composes two Supabase calls:
 *   1. RPC `is_staff(uid)` — verifies the caller is staff
 *   2. SELECT from client_workspaces with .is('archived_at', null) — verifies
 *      the workspace exists and is not archived
 *
 * Both calls go through `createServiceClient`, which we mock at the module
 * boundary so these tests run without a real DB.
 *
 * Counterpart helper `createWorkspaceScopedClient` throws on failure; this
 * one returns null so route handlers can branch on the result without
 * try/catch. Tests assert that exact contract.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

import { createServiceClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'

type MockOpts = {
  isStaff: boolean | null
  workspace: Record<string, unknown> | null
  workspaceError?: unknown
}

/**
 * Build a mocked Supabase service client matching the call chain in the helper:
 *   client.rpc('is_staff', { uid })
 *   client.from(t).select(cols).eq(col, val).is(col, val).single()
 */
function makeMockClient(opts: MockOpts) {
  const single = vi.fn().mockResolvedValue({
    data: opts.workspace,
    error:
      opts.workspaceError ?? (opts.workspace ? null : { message: 'not found' }),
  })
  const is = vi.fn().mockReturnValue({ single })
  const eq = vi.fn().mockReturnValue({ is })
  const select = vi.fn().mockReturnValue({ eq })
  const from = vi.fn().mockReturnValue({ select })
  const rpc = vi.fn().mockResolvedValue({ data: opts.isStaff, error: null })
  return { from, rpc, _spies: { single, is, eq, select, rpc } }
}

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const STAFF_USER_ID = '22222222-2222-2222-2222-222222222222'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('createStaffWorkspaceClient', () => {
  it('returns null when is_staff RPC returns false', async () => {
    const mock = makeMockClient({
      isStaff: false,
      workspace: { id: WORKSPACE_ID, name: 'Acme' },
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await createStaffWorkspaceClient(WORKSPACE_ID, STAFF_USER_ID)

    expect(result).toBeNull()
  })

  it('returns null when is_staff RPC returns null (unknown uuid)', async () => {
    const mock = makeMockClient({
      isStaff: null,
      workspace: { id: WORKSPACE_ID, name: 'Acme' },
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await createStaffWorkspaceClient(WORKSPACE_ID, STAFF_USER_ID)

    expect(result).toBeNull()
  })

  it('returns null when workspace lookup returns no row (missing or archived)', async () => {
    const mock = makeMockClient({ isStaff: true, workspace: null })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await createStaffWorkspaceClient(WORKSPACE_ID, STAFF_USER_ID)

    expect(result).toBeNull()
  })

  it('returns null when workspace lookup errors', async () => {
    const mock = makeMockClient({
      isStaff: true,
      workspace: null,
      workspaceError: { message: 'PGRST116: no rows' },
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await createStaffWorkspaceClient(WORKSPACE_ID, STAFF_USER_ID)

    expect(result).toBeNull()
  })

  it('returns { workspace, client, workspaceId } when both checks pass', async () => {
    const workspaceRow = {
      id: WORKSPACE_ID,
      name: 'Acme',
      slug: 'acme',
      created_by: '33333333-3333-3333-3333-333333333333',
      lens_id: null,
      brand_kit_id: null,
      agent_config: null,
      am_user_id: null,
      editorial_owner_name: null,
      interview_date: null,
      primary_beats: null,
      next_refresh_due: null,
      updated_by: null,
      version: 1,
      created_at: '2026-05-11T00:00:00Z',
      updated_at: '2026-05-11T00:00:00Z',
      archived_at: null,
    }
    const mock = makeMockClient({ isStaff: true, workspace: workspaceRow })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    const result = await createStaffWorkspaceClient(WORKSPACE_ID, STAFF_USER_ID)

    expect(result).not.toBeNull()
    expect(result?.workspace).toEqual(workspaceRow)
    expect(result?.workspaceId).toBe(WORKSPACE_ID)
    expect(result?.client).toBe(mock)
  })

  it('calls is_staff RPC with the correct uid parameter name', async () => {
    const mock = makeMockClient({ isStaff: true, workspace: { id: WORKSPACE_ID } })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    await createStaffWorkspaceClient(WORKSPACE_ID, STAFF_USER_ID)

    expect(mock._spies.rpc).toHaveBeenCalledWith('is_staff', { uid: STAFF_USER_ID })
  })

  it('filters workspace lookup on archived_at IS NULL', async () => {
    const mock = makeMockClient({ isStaff: true, workspace: { id: WORKSPACE_ID } })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)

    await createStaffWorkspaceClient(WORKSPACE_ID, STAFF_USER_ID)

    expect(mock._spies.is).toHaveBeenCalledWith('archived_at', null)
    expect(mock._spies.eq).toHaveBeenCalledWith('id', WORKSPACE_ID)
  })
})
