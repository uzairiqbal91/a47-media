/**
 * Tests for `POST /api/workspaces` (U1).
 *
 * Verifies the staff guard added in U1 runs AFTER auth.getUser() succeeds and
 * BEFORE body parsing. Also verifies post-staff-check behaviors still fire
 * (empty-name 400, slug conflict 23505 → 409) so the new guard doesn't shadow
 * existing validation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { POST } from '@/app/api/workspaces/route'

const getUser = vi.fn()
const rpc = vi.fn()
const insertSingle = vi.fn()

function buildSupabaseMock() {
  // Chainable from().insert().select().single() shape — `insertSingle` is the
  // terminal resolver each test overrides.
  return {
    auth: { getUser },
    rpc,
    from: vi.fn().mockReturnValue({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: insertSingle,
        }),
      }),
    }),
  }
}

vi.mocked(createClient).mockImplementation(async () => buildSupabaseMock() as never)

const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'

function buildRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/workspaces', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('POST /api/workspaces — staff guard (U1)', () => {
  it('returns 401 when there is no authenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await POST(buildRequest({ name: 'Acme' }))
    expect(res.status).toBe(401)
    expect(rpc).not.toHaveBeenCalled()
    expect(insertSingle).not.toHaveBeenCalled()
  })

  it('returns 403 when the user is authenticated but not staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: false, error: null })

    const res = await POST(buildRequest({ name: 'Acme' }))
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toMatch(/Staff/)
    expect(rpc).toHaveBeenCalledWith('is_staff', { uid: STAFF_USER_ID })
    expect(insertSingle).not.toHaveBeenCalled()
  })

  it('returns 403 when the is_staff RPC errors', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: null, error: { message: 'rpc failed' } })

    const res = await POST(buildRequest({ name: 'Acme' }))
    expect(res.status).toBe(403)
    expect(insertSingle).not.toHaveBeenCalled()
  })

  it('returns 400 when staff user sends empty name (validation still fires after staff check)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: true, error: null })

    const res = await POST(buildRequest({ name: '   ' }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/Name is required/)
    expect(insertSingle).not.toHaveBeenCalled()
  })

  it('returns 409 when staff user hits a slug conflict (23505 mapping preserved)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: true, error: null })
    insertSingle.mockResolvedValue({
      data: null,
      error: { code: '23505', message: 'duplicate key' },
    })

    const res = await POST(buildRequest({ name: 'Acme' }))
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error).toMatch(/slug/i)
  })

  it('returns 201 with workspace.created_by = user.id when staff user POSTs a valid body', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: true, error: null })
    insertSingle.mockResolvedValue({
      data: {
        id: 'w1',
        name: 'Acme',
        slug: 'acme',
        created_by: STAFF_USER_ID,
      },
      error: null,
    })

    const res = await POST(buildRequest({ name: 'Acme' }))
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.workspace.created_by).toBe(STAFF_USER_ID)
    expect(body.workspace.name).toBe('Acme')
  })
})
