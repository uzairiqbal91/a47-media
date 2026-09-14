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
import {
  createStaffWorkspaceClient,
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'

type MockOpts = {
  isStaff: boolean | null
  workspace: Record<string, unknown> | null
  workspaceError?: unknown
  isStaffError?: { message: string } | null
}

/**
 * Build a mocked Supabase service client matching the call chain in the helper:
 *   client.rpc('is_staff', { uid })
 *   client.from(t).select(cols).eq(col, val).is(col, val).single()
 */
function makeMockClient(opts: MockOpts) {
  const filters = new Map<string, unknown>()
  const single = vi.fn().mockImplementation(async () => ({
    data: opts.workspace && (!filters.has('workspace_kind') || (opts.workspace.workspace_kind ?? 'standard') === filters.get('workspace_kind')) ? opts.workspace : null,
    error:
      opts.workspaceError ?? (opts.workspace ? null : { message: 'not found' }),
  }))
  const is = vi.fn().mockReturnValue({ single })
  const eq = vi.fn((column: string, value: unknown): { eq: typeof eq; is: typeof is } => {
    filters.set(column, value)
    return { eq, is }
  })
  const select = vi.fn().mockReturnValue({ eq })
  const from = vi.fn().mockReturnValue({ select })
  const rpc = vi
    .fn()
    .mockResolvedValue({ data: opts.isStaff, error: opts.isStaffError ?? null })
  return { from, rpc, _spies: { single, is, eq, select, rpc } }
}

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const STAFF_USER_ID = '22222222-2222-2222-2222-222222222222'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('createStaffWorkspaceClient', () => {
  it.each([STAFF_USER_ID, 'other-staff'])('denies preview workspace to staff %s including its owner', async (actor) => {
    const mock = makeMockClient({ isStaff: true, workspace: {
      id: WORKSPACE_ID, created_by: STAFF_USER_ID, workspace_kind: 'mission_control_preview',
    } })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)
    expect(await createStaffWorkspaceSession(WORKSPACE_ID, actor))
      .toEqual({ ok: false, reason: 'workspace_not_found' })
  })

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

// ─── Discriminated-result variant (B4 / rel-005) ───
describe('createStaffWorkspaceSession (B4 / rel-005)', () => {
  it('returns { ok: false, reason: not_staff } when is_staff RPC returns false', async () => {
    const mock = makeMockClient({
      isStaff: false,
      workspace: { id: WORKSPACE_ID },
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)
    const result = await createStaffWorkspaceSession(WORKSPACE_ID, STAFF_USER_ID)
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.reason).toBe('not_staff')
  })

  it('returns { ok: false, reason: infra_error } when is_staff RPC errors', async () => {
    const mock = makeMockClient({
      isStaff: null,
      workspace: { id: WORKSPACE_ID },
      isStaffError: { message: 'pg connection lost' },
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)
    const result = await createStaffWorkspaceSession(WORKSPACE_ID, STAFF_USER_ID)
    expect(result.ok).toBe(false)
    if (result.ok === false) {
      expect(result.reason).toBe('infra_error')
      expect((result as { error: string }).error).toContain('pg connection lost')
    }
  })

  it('returns { ok: false, reason: workspace_not_found } on PGRST116', async () => {
    const mock = makeMockClient({
      isStaff: true,
      workspace: null,
      workspaceError: { code: 'PGRST116', message: 'no rows' },
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)
    const result = await createStaffWorkspaceSession(WORKSPACE_ID, STAFF_USER_ID)
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.reason).toBe('workspace_not_found')
  })

  it('returns { ok: false, reason: infra_error } on non-PGRST116 DB error', async () => {
    const mock = makeMockClient({
      isStaff: true,
      workspace: null,
      workspaceError: { code: '57014', message: 'query timeout' },
    })
    vi.mocked(createServiceClient).mockResolvedValue(mock as never)
    const result = await createStaffWorkspaceSession(WORKSPACE_ID, STAFF_USER_ID)
    expect(result.ok).toBe(false)
    if (result.ok === false) {
      expect(result.reason).toBe('infra_error')
    }
  })

  it('returns { ok: true, workspace, client, workspaceId } on success', async () => {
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
    const result = await createStaffWorkspaceSession(WORKSPACE_ID, STAFF_USER_ID)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.workspace).toEqual(workspaceRow)
      expect(result.workspaceId).toBe(WORKSPACE_ID)
    }
  })
})

describe('staffSessionErrorResponse (B4 / rel-005)', () => {
  it('maps not_staff to 403 with generic message', async () => {
    const res = staffSessionErrorResponse({ ok: false, reason: 'not_staff' })
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toMatch(/not found or staff access denied/i)
  })

  it('maps workspace_not_found to 403 with generic message (no enumeration leak)', async () => {
    const res = staffSessionErrorResponse({
      ok: false,
      reason: 'workspace_not_found',
    })
    expect(res.status).toBe(403)
    const body = await res.json()
    // The body MUST match the not_staff body verbatim — a probing attacker
    // shouldn't be able to enumerate workspace IDs via response diffing.
    expect(body.error).toMatch(/not found or staff access denied/i)
  })

  it('maps infra_error to 500 with detail', async () => {
    const res = staffSessionErrorResponse({
      ok: false,
      reason: 'infra_error',
      error: 'pg pool exhausted',
    })
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('staff_check_failed')
    expect(body.detail).toBe('pg pool exhausted')
  })
})
