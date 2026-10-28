import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const WS = '11111111-1111-4111-8111-111111111111'
const HABIT = '33333333-3333-4333-8333-333333333333'
const RUN = '44444444-4444-4444-8444-444444444444'

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  forbid: vi.fn(),
  keep: vi.fn(),
  apply: vi.fn(),
  mark: vi.fn(),
}))

vi.mock('@/lib/chat-preferences/actor', () => ({
  resolveChatPreferenceActor: mocks.resolve,
}))
vi.mock('@/lib/chat-preferences/store', () => ({
  keepChatPreferences: mocks.keep,
  applyUnansweredHabitReview: mocks.apply,
}))
vi.mock('@/lib/chat-preferences/consolidate', () => ({
  markHabitReviewPrompt: mocks.mark,
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({
  forbidIfExternal: mocks.forbid,
}))

import { POST } from './route'

const params = { params: Promise.resolve({ workspaceId: WS }) }

describe('habit review route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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
    mocks.keep.mockResolvedValue({ ok: true, ids: [HABIT] })
    mocks.apply.mockResolvedValue(undefined)
    mocks.mark.mockResolvedValue({ ok: true })
  })

  it('keeps the habits the person chose on this desk', async () => {
    const res = await POST(new NextRequest('http://localhost', {
      method: 'POST',
      body: JSON.stringify({ action: 'keep', ids: [HABIT] }),
    }), params)
    expect(res.status).toBe(200)
    expect(mocks.keep).toHaveBeenCalledWith(
      { marker: 'service' },
      { workspaceId: WS, actorUserId: 'user-1', ids: [HABIT] },
    )
  })

  it('does not let an external reviewer keep or dismiss', async () => {
    mocks.forbid.mockResolvedValue(Response.json({ error: 'Forbidden' }, { status: 403 }))
    const res = await POST(new NextRequest('http://localhost', {
      method: 'POST',
      body: JSON.stringify({ action: 'dismiss', run_id: RUN }),
    }), params)
    expect(res.status).toBe(403)
    expect(mocks.keep).not.toHaveBeenCalled()
    expect(mocks.mark).not.toHaveBeenCalled()
  })

  it('records a dismiss and applies the unanswered default', async () => {
    const res = await POST(new NextRequest('http://localhost', {
      method: 'POST',
      body: JSON.stringify({ action: 'dismiss', run_id: RUN }),
    }), params)
    expect(res.status).toBe(200)
    expect(mocks.apply).toHaveBeenCalledWith({ marker: 'service' }, WS)
    expect(mocks.mark).toHaveBeenCalledWith(
      { marker: 'service' },
      { workspaceId: WS, runId: RUN, action: 'dismiss' },
    )
  })
})
