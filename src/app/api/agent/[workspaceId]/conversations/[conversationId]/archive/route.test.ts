/**
 * ENG-119 (plan 2026-07-25-002, U7) — the archive/unarchive routes' auth ladder and status mapping.
 *
 * The assertion worth the most here is the R13 one: archive is gated on WORKSPACE ACCESS, not on
 * `canReply`. A workspace owner archiving a chat someone else started must succeed. Tightening this
 * to the reply guard "for consistency" is the plausible-looking change that would strand a departed
 * colleague's chats forever, and it is what the owner/staff cases below pin.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

const getUserMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
  createServiceClient: async () => ({
    rpc: async () => ({ data: true, error: null }),
  }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
const archiveMock = vi.fn()
const unarchiveMock = vi.fn()
vi.mock('@/lib/agent/archive-conversation', () => ({
  archiveConversation: (...a: unknown[]) => archiveMock(...a),
  unarchiveConversation: (...a: unknown[]) => unarchiveMock(...a),
}))

import { POST as ARCHIVE } from './route'
import { POST as UNARCHIVE } from '../unarchive/route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = '11111111-1111-1111-1111-111111111111'
const CONV = '22222222-2222-2222-2222-222222222222'
const OWNER = 'owner-1'
const STAFF = 'staff-1'

const params = Promise.resolve({ workspaceId: WS, conversationId: CONV })
const req = {} as unknown as NextRequest

function authorize(via: 'owner' | 'staff', actorUserId: string) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    client: { marker: 'service-client' },
    workspaceId: WS,
    actorUserId,
    via,
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  getUserMock.mockResolvedValue({ data: { user: { id: OWNER } } })
  archiveMock.mockResolvedValue({ status: 'ok', conversationId: CONV, archivedAt: '2026-07-25T00:00:00Z' })
  unarchiveMock.mockResolvedValue({ status: 'ok', conversationId: CONV, unarchivedAt: '2026-07-25T01:00:00Z' })
})

describe('archive route — auth ladder', () => {
  it('401s an unauthenticated POST before touching the helper', async () => {
    getUserMock.mockResolvedValue({ data: { user: null } })
    const res = await ARCHIVE(req, { params })
    expect(res.status).toBe(401)
    expect(archiveMock).not.toHaveBeenCalled()
  })

  it('403s an actor who is neither owner nor staff, with the standard opaque body', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    const res = await ARCHIVE(req, { params })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Workspace not found or access denied' })
    expect(archiveMock).not.toHaveBeenCalled()
  })

  it('R13 — the workspace OWNER may archive a chat they did not start', async () => {
    authorize('owner', OWNER)
    const res = await ARCHIVE(req, { params })
    expect(res.status).toBe(200)
    // The archiver stamped is the acting human, never the workspace creator or a service identity.
    expect(archiveMock).toHaveBeenCalledWith(
      { marker: 'service-client' },
      { workspaceId: WS, conversationId: CONV, actorUserId: OWNER },
    )
  })

  it('R13 — a STAFF viewer may archive any chat in the workspace', async () => {
    getUserMock.mockResolvedValue({ data: { user: { id: STAFF } } })
    authorize('staff', STAFF)
    const res = await ARCHIVE(req, { params })
    expect(res.status).toBe(200)
    expect(archiveMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ actorUserId: STAFF }))
  })

  it('passes the RESOLVED workspace id to the helper, not the raw route param', async () => {
    authorize('owner', OWNER)
    await ARCHIVE(req, { params })
    expect(archiveMock.mock.calls[0][1].workspaceId).toBe(WS)
  })
})

describe('archive route — status mapping', () => {
  it('is idempotent: a second archive is 200 with already_archived, not an error', async () => {
    authorize('owner', OWNER)
    archiveMock.mockResolvedValue({ status: 'already_archived' })
    const res = await ARCHIVE(req, { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'already_archived', conversationId: CONV })
  })

  it('404s a conversation id from another workspace', async () => {
    authorize('owner', OWNER)
    archiveMock.mockResolvedValue({ status: 'not_found' })
    const res = await ARCHIVE(req, { params })
    expect(res.status).toBe(404)
  })

  it('returns the archivedAt stamp on success', async () => {
    authorize('owner', OWNER)
    const res = await ARCHIVE(req, { params })
    expect(await res.json()).toEqual({
      status: 'ok', conversationId: CONV, archivedAt: '2026-07-25T00:00:00Z',
    })
  })
})

describe('unarchive route', () => {
  it('401s unauthenticated', async () => {
    getUserMock.mockResolvedValue({ data: { user: null } })
    expect((await UNARCHIVE(req, { params })).status).toBe(401)
  })

  it('403s an unauthorized actor', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    expect((await UNARCHIVE(req, { params })).status).toBe(403)
    expect(unarchiveMock).not.toHaveBeenCalled()
  })

  it('restores an archived chat', async () => {
    authorize('owner', OWNER)
    const res = await UNARCHIVE(req, { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      status: 'ok', conversationId: CONV, unarchivedAt: '2026-07-25T01:00:00Z',
    })
    expect(unarchiveMock).toHaveBeenCalledWith(
      { marker: 'service-client' },
      { workspaceId: WS, conversationId: CONV },
    )
  })

  it('is idempotent: unarchiving an active chat is 200 with not_archived', async () => {
    authorize('owner', OWNER)
    unarchiveMock.mockResolvedValue({ status: 'not_archived' })
    const res = await UNARCHIVE(req, { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'not_archived', conversationId: CONV })
  })

  it('404s a conversation id from another workspace', async () => {
    authorize('owner', OWNER)
    unarchiveMock.mockResolvedValue({ status: 'not_found' })
    expect((await UNARCHIVE(req, { params })).status).toBe(404)
  })
})
