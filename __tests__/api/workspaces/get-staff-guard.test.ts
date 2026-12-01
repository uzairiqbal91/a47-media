/**
 * Tests for `GET /api/workspaces` and `GET /api/workspaces/[id]` (U1).
 *
 * Both list and detail handlers now require `is_staff(user.id) = true` after
 * auth.getUser() succeeds. Non-staff callers must not be able to enumerate
 * workspace rows by either path.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { GET as GET_LIST } from '@/app/api/workspaces/route'
import { GET as GET_DETAIL } from '@/app/api/workspaces/[id]/route'

const getUser = vi.fn()
const rpc = vi.fn()
const listTerminal = vi.fn()
const detailTerminal = vi.fn()

function buildSupabaseMock() {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    order: vi.fn(() => listTerminal()),
    single: detailTerminal,
  }
  return {
    auth: { getUser },
    rpc,
    from: vi.fn(() => query),
  }
}

vi.mocked(createClient).mockImplementation(async () => buildSupabaseMock() as never)

const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'

const DETAIL_PARAMS = {
  params: Promise.resolve({ id: WORKSPACE_ID }),
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('GET /api/workspaces — staff guard (U1)', () => {
  it('returns 401 when there is no authenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await GET_LIST()
    expect(res.status).toBe(401)
    expect(rpc).not.toHaveBeenCalled()
    expect(listTerminal).not.toHaveBeenCalled()
  })

  it('returns 403 when the user is authenticated but not staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: false, error: null })

    const res = await GET_LIST()
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toMatch(/Staff/)
    expect(rpc).toHaveBeenCalledWith('is_staff', { uid: STAFF_USER_ID })
    expect(listTerminal).not.toHaveBeenCalled()
  })

  it('returns 200 with workspaces when the user is staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: true, error: null })
    listTerminal.mockResolvedValue({
      data: [{ id: 'w1', name: 'Acme' }],
      error: null,
    })

    const res = await GET_LIST()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.workspaces).toHaveLength(1)
    expect(body.workspaces[0].name).toBe('Acme')
  })
})

describe('GET /api/workspaces/[id] — staff guard (U1)', () => {
  it('returns 401 when there is no authenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    const res = await GET_DETAIL(
      new NextRequest('http://localhost/api/workspaces/x'),
      DETAIL_PARAMS
    )
    expect(res.status).toBe(401)
    expect(rpc).not.toHaveBeenCalled()
    expect(detailTerminal).not.toHaveBeenCalled()
  })

  it('returns 403 when the user is authenticated but not staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: false, error: null })

    const res = await GET_DETAIL(
      new NextRequest('http://localhost/api/workspaces/x'),
      DETAIL_PARAMS
    )
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toMatch(/Staff/)
    expect(detailTerminal).not.toHaveBeenCalled()
  })

  it('returns 200 with the workspace when the user is staff', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: true, error: null })
    detailTerminal.mockResolvedValue({
      data: { id: WORKSPACE_ID, name: 'Acme' },
      error: null,
    })

    const res = await GET_DETAIL(
      new NextRequest('http://localhost/api/workspaces/x'),
      DETAIL_PARAMS
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.workspace.id).toBe(WORKSPACE_ID)
  })
})

describe('GET /api/workspaces/[id] — database errors stay server-side (ENG-2488)', () => {
  const LEAK = 'relation "client_workspaces" violates constraint workspace_kind_check'

  it('a failed access read answers 500 with a plain sentence, not the database message', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: true, error: null })
    detailTerminal.mockResolvedValueOnce({ data: null, error: { code: '42P01', message: LEAK } })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await GET_DETAIL(new NextRequest(`http://localhost/api/workspaces/${WORKSPACE_ID}`), DETAIL_PARAMS)
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(JSON.stringify(body)).not.toContain('workspace_kind_check')
    expect(body.error).toMatch(/Could not load this workspace/)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('a failed detail read answers 500 with a plain sentence, not the database message', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: true, error: null })
    detailTerminal
      .mockResolvedValueOnce({ data: { id: WORKSPACE_ID }, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: '42P01', message: LEAK } })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await GET_DETAIL(new NextRequest(`http://localhost/api/workspaces/${WORKSPACE_ID}`), DETAIL_PARAMS)
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(JSON.stringify(body)).not.toContain('workspace_kind_check')
    expect(body.error).toMatch(/Could not load this workspace/)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('a staff-check outage answers 500, not "Staff access required" (ENG-2502)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: null, error: { message: 'connection terminated unexpectedly' } })
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await GET_DETAIL(new NextRequest(`http://localhost/api/workspaces/${WORKSPACE_ID}`), DETAIL_PARAMS)
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toMatch(/Could not load this workspace/)
    expect(JSON.stringify(body)).not.toContain('connection terminated')
    expect(detailTerminal).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('a missing workspace still answers 404', async () => {
    getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
    rpc.mockResolvedValue({ data: true, error: null })
    detailTerminal.mockResolvedValueOnce({ data: null, error: { code: 'PGRST116', message: 'no rows' } })

    const res = await GET_DETAIL(new NextRequest(`http://localhost/api/workspaces/${WORKSPACE_ID}`), DETAIL_PARAMS)
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('Workspace not found')
  })
})
