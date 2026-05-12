/**
 * Tests for `POST /api/workspaces/migrate` (U1 + B5 / sec-04).
 *
 * Every mode requires `is_staff(auth.uid()) = true` after auth.getUser().
 * Previously only `mode: 'self'` enforced the staff check — `mode: 'dry-run'`
 * skipped it and used the service client to enumerate platform-wide row
 * counts across 9 tables. B5 / sec-04 hoists the staff check above the
 * mode branching so dry-run is also gated. `mode: 'all'` keeps its
 * stricter `ADMIN_USER_IDS` allowlist on TOP of the staff gate.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/workspace/workspace-migration', () => ({
  migratePublisherToWorkspaces: vi.fn(),
  migrateAllPublishers: vi.fn(),
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  migratePublisherToWorkspaces,
  migrateAllPublishers,
} from '@/lib/workspace/workspace-migration'
import { POST } from '@/app/api/workspaces/migrate/route'

const getUser = vi.fn()
const rpc = vi.fn()

vi.mocked(createClient).mockImplementation(
  async () => ({ auth: { getUser }, rpc }) as never
)
vi.mocked(createServiceClient).mockImplementation(async () => ({}) as never)

const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

function buildRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/workspaces/migrate', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('POST /api/workspaces/migrate — staff guard on mode:self (U1)', () => {
  it('returns 401 when there is no authenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await POST(buildRequest({ mode: 'self' }))
    expect(res.status).toBe(401)
    expect(rpc).not.toHaveBeenCalled()
    expect(migratePublisherToWorkspaces).not.toHaveBeenCalled()
  })

  it('returns 403 when authenticated user is not staff (mode: self)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: false, error: null })

    const res = await POST(buildRequest({ mode: 'self' }))
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toMatch(/Staff/)
    expect(rpc).toHaveBeenCalledWith('is_staff', { uid: STAFF_USER_ID })
    expect(migratePublisherToWorkspaces).not.toHaveBeenCalled()
  })

  it('returns 403 when authenticated user has no body (defaults to mode: self) and is not staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: false, error: null })

    const res = await POST(buildRequest({}))
    expect(res.status).toBe(403)
    expect(migratePublisherToWorkspaces).not.toHaveBeenCalled()
  })

  it('runs the migration when authenticated user is staff (mode: self)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: true, error: null })
    vi.mocked(migratePublisherToWorkspaces).mockResolvedValue({
      publisherId: STAFF_USER_ID,
      workspacesCreated: 1,
      runsAssigned: 0,
      contentOutputsAssigned: 0,
      errors: [],
    } as never)

    const res = await POST(buildRequest({ mode: 'self' }))
    expect(res.status).toBe(200)
    expect(migratePublisherToWorkspaces).toHaveBeenCalledOnce()
  })

  it('mode: all is still gated by ADMIN_USER_IDS — staff alone is not enough (B5 / sec-04)', async () => {
    // The staff gate is now hoisted above the mode branch, so it DOES fire
    // for mode:'all'. But ADMIN_USER_IDS remains a stricter additional gate.
    // Result: a staff user who isn't in ADMIN_USER_IDS still gets 403, just
    // with the admin-specific message after passing the staff check.
    const prev = process.env.ADMIN_USER_IDS
    delete process.env.ADMIN_USER_IDS
    try {
      getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
      rpc.mockResolvedValue({ data: true, error: null })

      const res = await POST(buildRequest({ mode: 'all' }))
      expect(res.status).toBe(403)
      const body = await res.json()
      expect(body.error).toMatch(/admin/i)
      // The staff gate fires first (one RPC call), then the admin gate denies.
      expect(rpc).toHaveBeenCalledWith('is_staff', { uid: STAFF_USER_ID })
      expect(migrateAllPublishers).not.toHaveBeenCalled()
    } finally {
      if (prev !== undefined) process.env.ADMIN_USER_IDS = prev
    }
  })

  // ─── B5 / sec-04: dry-run was the leak ───

  it('returns 403 when non-staff calls mode: dry-run (B5 / sec-04)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: false, error: null })

    const res = await POST(buildRequest({ mode: 'dry-run' }))
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toMatch(/Staff/)
    // Most importantly: the service client was never reached. Previously,
    // the dry-run branch jumped straight to `createServiceClient()` and
    // counted rows across 9 platform tables — exposing dataset size to
    // any signed-in user.
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns 401 when unauthenticated calls mode: dry-run (B5 / sec-04)', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await POST(buildRequest({ mode: 'dry-run' }))
    expect(res.status).toBe(401)
    expect(rpc).not.toHaveBeenCalled()
    expect(createServiceClient).not.toHaveBeenCalled()
  })
})
