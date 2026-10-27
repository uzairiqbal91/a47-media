/**
 * ENG-1561 — the chat's piece links carry the style set name for A47 staff only, as feed cards do.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const isStaff = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: async () => ({
    ok: true,
    client: {
      from: () => ({
        select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'conv-1' } }) }) }) }),
      }),
    },
  }),
  workspaceActorErrorResponse: () => new Response(null, { status: 403 }),
  isStaffActor: (...args: unknown[]) => isStaff(...args),
}))
vi.mock('@/lib/agent/chat-piece-links', () => ({
  loadConversationPieceLinks: async () => ({
    'msg-1': [{ contentOutputId: 'co-1', kind: 'made', formatName: 'Carousel', styleSetName: 'Clean Arc' }],
  }),
}))

import { GET } from './route'

const params = { params: Promise.resolve({ workspaceId: 'ws-1', conversationId: 'conv-1' }) }

describe('GET conversation pieces', () => {
  beforeEach(() => { isStaff.mockReset() })

  it('keeps the style set name for staff', async () => {
    isStaff.mockResolvedValue(true)
    const res = await GET(new Request('http://x') as never, params)
    expect((await res.json()).links['msg-1'][0]).toMatchObject({ styleSetName: 'Clean Arc' })
  })

  it('drops it for anyone else, and when the staff lookup fails', async () => {
    isStaff.mockResolvedValueOnce(false)
    const client = await GET(new Request('http://x') as never, params)
    expect((await client.json()).links['msg-1'][0]).toEqual({ contentOutputId: 'co-1', kind: 'made', formatName: 'Carousel' })

    isStaff.mockRejectedValueOnce(new Error('down'))
    const failed = await GET(new Request('http://x') as never, params)
    expect(failed.status).toBe(200)
    expect((await failed.json()).links['msg-1'][0]).not.toHaveProperty('styleSetName')
  })
})
