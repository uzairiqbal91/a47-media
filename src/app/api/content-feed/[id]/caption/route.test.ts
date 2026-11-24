/**
 * @vitest-environment node
 *
 * ENG-2325 — who may save a caption, and what each refusal answers.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

const m = vi.hoisted(() => ({
  user: { id: 'staff-1' } as { id: string } | null,
  piece: { id: 'co-1', client_workspace_id: 'ws-1' } as Record<string, unknown> | null,
  forbid: vi.fn(),
  actor: vi.fn(),
  save: vi.fn(),
  rules: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: m.user } }) } }),
  createServiceClient: async () => ({
    from: () => {
      const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: m.piece, error: null }) }
      return query
    },
  }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: m.forbid }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: m.actor,
  workspaceActorErrorResponse: () => NextResponse.json({ error: 'no' }, { status: 403 }),
}))
vi.mock('@/lib/content/save-carousel-caption', () => ({ saveCarouselCaption: m.save }))
vi.mock('@/lib/mcp/post-it-caption', () => ({ loadCaptionRules: m.rules }))

import { GET, POST } from './route'

const ctx = { params: Promise.resolve({ id: 'co-1' }) }
const post = (body: unknown) => POST({ json: async () => body } as never, ctx)
const BODY = { caption: 'New.', baseCaption: 'Old.' }

beforeEach(() => {
  vi.clearAllMocks()
  m.user = { id: 'staff-1' }
  m.piece = { id: 'co-1', client_workspace_id: 'ws-1' }
  m.forbid.mockResolvedValue(null)
  m.actor.mockResolvedValue({ ok: true })
  m.save.mockResolvedValue({ status: 'saved', caption: 'New.', reviewStatus: 'approved', disclaimerKept: false, unbackedNumbers: ['91%'] })
  m.rules.mockResolvedValue({ bans: ['emoji'], wordsToAvoid: [] })
})

describe('/api/content-feed/[id]/caption', () => {
  it('saves for an allowed person, on the piece\'s own workspace (never one from the request)', async () => {
    const res = await post({ ...BODY, workspaceId: 'ws-other', actorUserId: 'someone' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ caption: 'New.', reviewStatus: 'approved', disclaimerKept: false, unbackedNumbers: ['91%'] })
    expect(m.actor).toHaveBeenCalledWith('ws-1', 'staff-1')
    expect(m.save).toHaveBeenCalledWith(expect.anything(), { workspaceId: 'ws-1', contentOutputId: 'co-1', caption: 'New.', expected: 'Old.', actorUserId: 'staff-1' })
  })

  it('refuses signed-out, an invited client, someone else\'s workspace and a piece with no workspace', async () => {
    m.user = null
    expect((await post(BODY)).status).toBe(401)
    m.user = { id: 'client-1' }
    m.forbid.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
    expect((await post(BODY)).status).toBe(403)
    expect((await GET({} as never, ctx)).status).toBe(403)
    m.forbid.mockResolvedValue(null)
    m.actor.mockResolvedValue({ ok: false, reason: 'not_authorized' })
    expect((await post(BODY)).status).toBe(403)
    m.piece = { id: 'co-1', client_workspace_id: null }
    expect((await post(BODY)).status).toBe(403)
    m.piece = null
    expect((await post(BODY)).status).toBe(404)
    expect(m.save).not.toHaveBeenCalled()
  })

  it('needs both captions', async () => {
    for (const body of [null, {}, { caption: 'x' }, { caption: 1, baseCaption: '' }, { caption: 'x'.repeat(20_001), baseCaption: '' }]) {
      expect((await post(body)).status).toBe(400)
    }
    expect(m.save).not.toHaveBeenCalled()
  })

  it.each([
    [{ status: 'stale', caption: 'Theirs.' }, 409, 'caption_changed'],
    [{ status: 'locked', reason: 'posted' }, 409, 'posted'],
    [{ status: 'locked', reason: 'regulated_publish' }, 409, 'posted'],
    [{ status: 'locked', reason: 'rejected' }, 409, 'rejected'],
    [{ status: 'not_current' }, 409, 'not_current'],
    [{ status: 'refused', message: 'Too long.' }, 422, 'caption_refused'],
    [{ status: 'unsupported' }, 422, 'unsupported'],
    [{ status: 'unavailable' }, 503, 'unavailable'],
  ])('%j → %i', async (saved, status, code) => {
    m.save.mockResolvedValue(saved)
    const res = await post(BODY)
    expect(res.status).toBe(status)
    const json = await res.json()
    expect(json.code).toBe(code)
    if (code === 'caption_changed') expect(json).toMatchObject({ error: 'The caption changed since you opened it. Nothing was saved.', caption: 'Theirs.' })
  })

  it('a retried save that had landed is a plain success', async () => {
    m.save.mockResolvedValue({ status: 'unchanged', caption: 'New.', reviewStatus: 'approved', disclaimerKept: false, unbackedNumbers: [] })
    const res = await post(BODY)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ caption: 'New.', reviewStatus: 'approved' })
  })

  it('a failed save is a 500 in plain words', async () => {
    m.save.mockRejectedValue(new Error('db'))
    const res = await post(BODY)
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('Could not save the caption. Try again.')
  })

  it('GET gives the brand\'s caption rules', async () => {
    expect(await (await GET({} as never, ctx)).json()).toEqual({ rules: { bans: ['emoji'], wordsToAvoid: [] } })
    expect(m.rules).toHaveBeenCalledWith(expect.anything(), 'ws-1')
  })
})
