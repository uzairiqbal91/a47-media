/**
 * Tests for `GET /api/workspaces/cutover-status` staff guard
 * (post-PR-222 ce-code-review sec-new-02 / P1).
 *
 * The cutover-status report leaks platform-wide row counts (publishers,
 * client_workspaces with/without lens_id, total workspace counts) used to
 * gate SET NOT NULL on legacy columns. Previously it required only
 * `auth.getUser()` — any signed-in non-staff user could enumerate counts.
 *
 * Fix: gate the route behind `is_staff(uid)` via the service-role client,
 * matching the GET /api/workspaces and POST /api/workspaces guards.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/workspace/cutover-verification', () => ({
  verifyCutoverReadiness: vi.fn(),
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { verifyCutoverReadiness } from '@/lib/workspace/cutover-verification'
import { GET } from '@/app/api/workspaces/cutover-status/route'

const getUser = vi.fn()
const rpc = vi.fn()

vi.mocked(createClient).mockImplementation(
  async () =>
    ({
      auth: { getUser },
    }) as never,
)

vi.mocked(createServiceClient).mockImplementation(
  async () => ({ rpc }) as never,
)

const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('GET /api/workspaces/cutover-status — staff guard (sec-new-02)', () => {
  it('returns 401 when there is no authenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await GET()
    expect(res.status).toBe(401)
    // is_staff RPC must NOT fire — auth check is the first gate.
    expect(rpc).not.toHaveBeenCalled()
    // The expensive cutover-verification query must NOT fire on auth fail.
    expect(verifyCutoverReadiness).not.toHaveBeenCalled()
  })

  it('returns 403 when the user is authenticated but not staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: false, error: null })

    const res = await GET()
    expect(res.status).toBe(403)
    expect(rpc).toHaveBeenCalledWith('is_staff', { uid: STAFF_USER_ID })
    // The expensive query must NOT fire when the staff check fails.
    expect(verifyCutoverReadiness).not.toHaveBeenCalled()
  })

  it('returns 500 when the is_staff RPC throws an infra error', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: null, error: { message: 'connection lost' } })

    const res = await GET()
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('staff_check_failed')
    // ENG-2488 — the database's own message stays in the server log, never in the reply.
    expect(JSON.stringify(body)).not.toContain('connection lost')
    expect(verifyCutoverReadiness).not.toHaveBeenCalled()
  })

  it('returns 200 with the report when the user is staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: true, error: null })
    vi.mocked(verifyCutoverReadiness).mockResolvedValue({
      ready: true,
      missing_workspace_count: 0,
    } as never)

    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ready).toBe(true)
    expect(verifyCutoverReadiness).toHaveBeenCalledTimes(1)
  })
})
