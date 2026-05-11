/**
 * Tests for `POST /api/workspaces/migrate` (U1).
 *
 * Only the `mode: 'self'` branch gets a new `is_staff` guard. The `mode: 'all'`
 * branch keeps its existing `ADMIN_USER_IDS` gate — verified untouched.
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

  it('leaves mode: all guarded by ADMIN_USER_IDS, not is_staff', async () => {
    // Force the non-staff path; if mode:'all' were re-routed through is_staff,
    // this user would be denied. Instead, ADMIN_USER_IDS is unset → 403 via
    // the existing admin gate (different error string, no rpc call).
    const prev = process.env.ADMIN_USER_IDS
    delete process.env.ADMIN_USER_IDS
    try {
      getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
      rpc.mockResolvedValue({ data: true, error: null })

      const res = await POST(buildRequest({ mode: 'all' }))
      expect(res.status).toBe(403)
      const body = await res.json()
      expect(body.error).toMatch(/admin/i)
      // The mode:'all' branch must NOT touch the is_staff RPC.
      expect(rpc).not.toHaveBeenCalled()
      expect(migrateAllPublishers).not.toHaveBeenCalled()
    } finally {
      if (prev !== undefined) process.env.ADMIN_USER_IDS = prev
    }
  })
})
