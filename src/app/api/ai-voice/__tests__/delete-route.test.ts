import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const mockGetUser = vi.fn()
const mockMaybeSingle = vi.fn()
const mockRemove = vi.fn()
const mockRowDelete = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mockGetUser } }),
  createServiceClient: async () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mockMaybeSingle }) }),
      delete: () => ({ eq: () => ({ eq: (..._a: unknown[]) => { mockRowDelete(); return Promise.resolve({ error: null }) } }) }),
    }),
    storage: { from: () => ({ remove: mockRemove }) },
  }),
}))

import { DELETE } from '../[id]/route'

const ID = '3e0c2b34-1111-4222-8333-abcdefabcdef'
const del = () =>
  DELETE(new NextRequest(`http://localhost/api/ai-voice/${ID}`, { method: 'DELETE' }), {
    params: Promise.resolve({ id: ID }),
  })

describe('DELETE /api/ai-voice/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    mockMaybeSingle.mockResolvedValue({ data: { id: ID, publisher_id: 'user-1', storage_path: `user-1/${ID}.mp3` }, error: null })
    mockRemove.mockResolvedValue({ error: null })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('deletes the owner\'s row and its stored object', async () => {
    const res = await del()
    expect(res.status).toBe(200)
    expect(mockRemove).toHaveBeenCalledWith([`user-1/${ID}.mp3`])
    expect(mockRowDelete).toHaveBeenCalled()
  })

  it("refuses another publisher's row as 404 — no delete, no existence leak", async () => {
    mockMaybeSingle.mockResolvedValue({ data: { id: ID, publisher_id: 'someone-else', storage_path: 'x' }, error: null })
    const res = await del()
    expect(res.status).toBe(404)
    expect(mockRemove).not.toHaveBeenCalled()
    expect(mockRowDelete).not.toHaveBeenCalled()
  })

  it('404 for a missing row', async () => {
    mockMaybeSingle.mockResolvedValue({ data: null, error: null })
    const res = await del()
    expect(res.status).toBe(404)
    expect(mockRowDelete).not.toHaveBeenCalled()
  })

  it('400 for a non-UUID id before any lookup', async () => {
    const res = await DELETE(new NextRequest('http://localhost/api/ai-voice/evil', { method: 'DELETE' }), {
      params: Promise.resolve({ id: 'evil' }),
    })
    expect(res.status).toBe(400)
    expect(mockMaybeSingle).not.toHaveBeenCalled()
  })

  it('401 when unauthenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })
    const res = await del()
    expect(res.status).toBe(401)
  })
})
