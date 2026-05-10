/**
 * Tests for `GET /api/clients` (U5).
 *
 * The route is a thin wrapper around `listClientWorkspaces` (covered in
 * `__tests__/lib/clients/client-crud.test.ts`). Here we focus on the guard
 * rails the route owns: auth (401) and staff gate (403).
 *
 * Mocking strategy: stub `@/lib/supabase/server` so we control the auth result
 * and the service client's `is_staff` RPC + `listClientWorkspaces` call.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// vi.mock() is hoisted — keep factories self-contained and reach into the
// mocks via vi.mocked(...) after the imports.
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/clients/client-crud', () => ({
  listClientWorkspaces: vi.fn(),
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { GET } from '@/app/api/clients/route'
import { listClientWorkspaces } from '@/lib/clients/client-crud'

const getUser = vi.fn()
const isStaffRpc = vi.fn()

vi.mocked(createClient).mockImplementation(
  async () => ({ auth: { getUser } }) as never
)
vi.mocked(createServiceClient).mockImplementation(
  async () => ({ rpc: isStaffRpc }) as never
)
vi.mocked(listClientWorkspaces).mockResolvedValue([
  {
    id: 'w1',
    name: 'Acme',
    slug: 'acme',
    am_user_id: null,
    am_name: null,
    lens_id: null,
    lens_status: 'definitive',
    next_refresh_due: null,
    last_edited_by_user_id: null,
    last_edited_by_name: null,
    last_edited_at: '2026-05-01T00:00:00Z',
  },
])

const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('GET /api/clients', () => {
  it('returns 401 when there is no authenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await GET()
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toMatch(/Unauthorized/)
    expect(listClientWorkspaces).not.toHaveBeenCalled()
  })

  it('returns 403 when the user is authenticated but not staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    isStaffRpc.mockResolvedValue({ data: false, error: null })

    const res = await GET()
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toMatch(/Staff/)
    expect(listClientWorkspaces).not.toHaveBeenCalled()
  })

  it('returns 200 with clients when the user is staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    isStaffRpc.mockResolvedValue({ data: true, error: null })

    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.clients).toHaveLength(1)
    expect(body.clients[0].name).toBe('Acme')
    expect(listClientWorkspaces).toHaveBeenCalledOnce()
  })

  // Listed sort behaviour is covered exhaustively in
  // `__tests__/lib/clients/client-crud.test.ts`; the route just forwards the
  // helper's output.
  it.todo('returns rows sorted overdue-first when helper returns ordered list')
  it.todo('forwards a stable shape so the UI can hydrate without re-shaping')
})
