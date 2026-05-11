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
  // Generic chain that supports both:
  //   from().select().is().order()   → list terminal
  //   from().select().eq().is().single() → detail terminal
  const orderChain = { then: undefined } as unknown
  const listChain = {
    select: vi.fn().mockReturnValue({
      is: vi.fn().mockReturnValue({
        order: vi.fn().mockImplementation(() => listTerminal()),
      }),
    }),
  }
  // For detail: select().eq().is().single()
  const detailChain = {
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        is: vi.fn().mockReturnValue({
          single: detailTerminal,
        }),
      }),
    }),
  }
  // Route both shapes through a `from` that returns an object exposing both.
  // The list route calls .select(...).is(...).order(...); the detail route
  // calls .select(...).eq(...).is(...).single(). Merging shapes is safe
  // because each route only touches its own subset.
  return {
    auth: { getUser },
    rpc,
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        is: listChain.select().is,
        eq: detailChain.select().eq,
      }),
    }),
    _orderChain: orderChain,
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
