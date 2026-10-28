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
  applyReview: vi.fn(),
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
  applyUnansweredHabitReview: mocks.applyReview,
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
    mocks.applyReview.mockResolvedValue(undefined)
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
      { workspaceId: WS, preferenceId: HABIT, actorUserId: 'user-1' },
    )

    const restored = await PATCH(new NextRequest('http://localhost'), itemParams)
    expect(restored.status).toBe(200)
    expect(mocks.restore).toHaveBeenCalledWith(
      { marker: 'service' },
      { workspaceId: WS, preferenceId: HABIT, reviewStatus: 'kept' },
    )
  })

  it('names the habits the last run added, merged, and dropped', async () => {
    mocks.list.mockResolvedValue([{
      id: '33333333-3333-4333-8333-333333333333',
      rule_text: 'Use a carousel.',
      review_status: 'kept',
      decided_by: null,
      source: 'dreamed',
      created_at: '2020-01-01T00:00:00.000Z',
      conversation_id: null,
    }])
    mocks.lastRun.mockResolvedValue({
      id: '44444444-4444-4444-8444-444444444444',
      kind: 'dream',
      created_at: '2020-01-01T00:00:00.000Z',
      added_count: 1,
      merged_count: 1,
      dropped_count: 1,
      added: [{ id: '33333333-3333-4333-8333-333333333333', rule_text: 'Use a carousel.' }],
      merged: [{
        reason: 'exact',
        kept: { id: 'k', rule_text: 'Open with the fact.' },
        dropped: { id: 'd', rule_text: 'Open with the fact' },
      }],
      dropped: [{ id: 'x', rule_text: 'One-off aside.', reason: 'one_off' }],
      review_prompt_answered_at: null,
      review_prompt_dismissed_at: null,
    })
    const res = await GET(new NextRequest('http://localhost'), listParams)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.last_run.added).toEqual([{ id: '33333333-3333-4333-8333-333333333333', rule_text: 'Use a carousel.' }])
    expect(body.last_run.merged[0].dropped.rule_text).toBe('Open with the fact')
    expect(body.last_run.dropped[0].rule_text).toBe('One-off aside.')
    expect(body.review_card.habits.map((habit: { id: string }) => habit.id)).toEqual([
      '33333333-3333-4333-8333-333333333333',
    ])
    expect(mocks.applyReview).toHaveBeenCalled()
  })

  it('does not let an external reviewer remove a habit', async () => {
    mocks.forbid.mockResolvedValue(Response.json({ error: 'Forbidden' }, { status: 403 }))
    const res = await DELETE(new NextRequest('http://localhost'), itemParams)
    expect(res.status).toBe(403)
    expect(mocks.remove).not.toHaveBeenCalled()
  })
})
