import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const WS = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const HABIT = '33333333-3333-4333-8333-333333333333'

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  list: vi.fn(),
  remove: vi.fn(),
  restore: vi.fn(),
  forbid: vi.fn(),
  lastRun: vi.fn(),
}))

vi.mock('@/lib/chat-preferences/actor', () => ({
  resolveChatPreferenceActor: mocks.resolve,
}))
vi.mock('@/lib/chat-preferences/store', () => ({
  listLearnedHabits: mocks.list,
  removeChatPreference: mocks.remove,
  restoreChatPreference: mocks.restore,
}))
vi.mock('@/lib/chat-preferences/consolidate', () => ({
  loadLatestPreferenceLearningRun: mocks.lastRun,
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({
  forbidIfExternal: mocks.forbid,
}))

import { GET } from './route'
import { DELETE, PATCH } from './[id]/route'

const listParams = { params: Promise.resolve({ workspaceId: WS }) }
const itemParams = { params: Promise.resolve({ workspaceId: WS, id: HABIT }) }

function allowed() {
  mocks.resolve.mockResolvedValue({
    ok: true,
    session: {
      client: { marker: 'service' },
      workspaceId: WS,
      actorUserId: 'user-1',
      via: 'owner',
    },
  })
  mocks.forbid.mockResolvedValue(null)
}

describe('chat preference routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.list.mockResolvedValue([])
    mocks.lastRun.mockResolvedValue(null)
    mocks.remove.mockResolvedValue({ ok: true })
    mocks.restore.mockResolvedValue({ ok: true })
    allowed()
  })

  it('does not read another workspace when the user is not on it', async () => {
    mocks.resolve.mockResolvedValue({
      ok: false,
      response: Response.json({ error: 'Workspace not found or access denied' }, { status: 403 }),
    })
    const res = await GET(new NextRequest('http://localhost'), {
      params: Promise.resolve({ workspaceId: OTHER }),
    })
    expect(res.status).toBe(403)
    expect(mocks.list).not.toHaveBeenCalled()
  })

  it('lists habits only for the workspace the actor was resolved to', async () => {
    await GET(new NextRequest('http://localhost'), listParams)
    expect(mocks.list).toHaveBeenCalledWith({ marker: 'service' }, WS)
  })

  it('does not remove another workspace habit when the user is not on it', async () => {
    mocks.resolve.mockResolvedValue({
      ok: false,
      response: Response.json({ error: 'Workspace not found or access denied' }, { status: 403 }),
    })
    const res = await DELETE(new NextRequest('http://localhost'), {
      params: Promise.resolve({ workspaceId: OTHER, id: HABIT }),
    })
    expect(res.status).toBe(403)
    expect(mocks.remove).not.toHaveBeenCalled()
    expect(mocks.restore).not.toHaveBeenCalled()
  })

  it('removes and restores only inside the resolved workspace', async () => {
    const removed = await DELETE(new NextRequest('http://localhost'), itemParams)
    expect(removed.status).toBe(200)
    expect(mocks.remove).toHaveBeenCalledWith(
      { marker: 'service' },
      { workspaceId: WS, preferenceId: HABIT },
    )

    const restored = await PATCH(new NextRequest('http://localhost'), itemParams)
    expect(restored.status).toBe(200)
    expect(mocks.restore).toHaveBeenCalledWith(
      { marker: 'service' },
      { workspaceId: WS, preferenceId: HABIT },
    )
  })

  it('does not let an external reviewer remove a habit', async () => {
    mocks.forbid.mockResolvedValue(Response.json({ error: 'Forbidden' }, { status: 403 }))
    const res = await DELETE(new NextRequest('http://localhost'), itemParams)
    expect(res.status).toBe(403)
    expect(mocks.remove).not.toHaveBeenCalled()
  })
})
