/**
 * ENG-1656 — the style switch is refused until something paints the version it opens. Before,
 * the piece said "Using" the new set while its pictures stayed in the old one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const switchPieceStyle = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'staff-1' } } }) } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: async () => ({ ok: true, client: {} }),
  isStaffActor: async () => true,
  workspaceActorErrorResponse: () => new Response(null, { status: 404 }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: async () => null }))
vi.mock('@/lib/brand/style-choice', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/brand/style-choice')>()),
  switchPieceStyle: (...args: unknown[]) => switchPieceStyle(...args),
}))

import { POST } from './route'

const params = Promise.resolve({
  workspaceId: '55555555-5555-4555-8555-555555555555',
  contentOutputId: '77777777-7777-4777-8777-777777777777',
})

describe('POST style-choice', () => {
  beforeEach(() => switchPieceStyle.mockReset())

  it('refuses a switch and opens no version while nothing repaints it', async () => {
    const res = await POST(
      new Request('http://x', { method: 'POST', body: JSON.stringify({ setId: 'auto' }) }),
      { params },
    )
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/not ready yet/)
    expect(switchPieceStyle).not.toHaveBeenCalled()
  })
})
