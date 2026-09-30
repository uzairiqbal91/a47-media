import { beforeEach, afterEach, expect, it, vi } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))
import { createPreviewSessionState } from '@/lib/mission-control/preview/state'
import { PREVIEW_SEED_VERSION } from '@/lib/mission-control/preview/types'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), resolve: vi.fn(), commit: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }))
vi.mock('@/lib/mission-control/preview/session-store', () => ({
  resolvePreviewSession: mocks.resolve, commitPreviewPatch: mocks.commit,
}))

const actor = '10000000-0000-4000-8000-000000000001'
const sessionId = '20000000-0000-4000-8000-000000000001'
const workspaceId = '30000000-0000-4000-8000-000000000001'
const snapshot = { id: sessionId, workspaceId, state: createPreviewSessionState(new Date('2026-09-15T08:00:00Z')), revision: 2, expiresAt: '2026-09-16T08:00:00.000Z' }
const context = { params: Promise.resolve({ sessionId }) }
const expectedSnapshot = { sessionId, seedVersion: PREVIEW_SEED_VERSION, state: snapshot.state, revision: 2, expiresAt: snapshot.expiresAt, chatEnabled: true }
function request(body: unknown, method = 'POST') { return new Request('http://localhost/api', { method, body: JSON.stringify(body) }) }
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('MISSION_CONTROL_PREVIEW_CHAT_ENABLED', 'true')
  mocks.getUser.mockResolvedValue({ data: { user: { id: actor } } })
  mocks.resolve.mockResolvedValue(snapshot)
  mocks.commit.mockResolvedValue({ snapshot, appliedPatch: { type: 'session.reset' }, created: false })
})
afterEach(() => vi.unstubAllEnvs())

import { GET, PATCH } from './route'
it('reads using the exact authenticated actor and session', async () => {
  const response = await GET(new Request('http://localhost'), context)
  expect(await response.json()).toEqual(expectedSnapshot)
  expect(mocks.resolve).toHaveBeenCalledWith(sessionId, actor)
})
it.each(['GET', 'PATCH'])('requires authentication for %s', async method => {
  mocks.getUser.mockResolvedValue({ data: { user: null } })
  const response = method === 'GET' ? await GET(new Request('http://localhost'), context) : await PATCH(request({}, 'PATCH'), context)
  expect(response.status).toBe(401)
  expect(mocks.resolve).not.toHaveBeenCalled(); expect(mocks.commit).not.toHaveBeenCalled()
})
it.each([
  ['Preview session is unavailable', 404, 'PREVIEW_SESSION_UNAVAILABLE'],
  ['PREVIEW_SESSION_RESET_REQUIRED', 409, 'PREVIEW_SESSION_RESET_REQUIRED'],
])('fails closed for %s before patching', async (error, status, code) => {
  mocks.resolve.mockRejectedValue(new Error(error))
  const response = await PATCH(request({ mutationId: 'edit-1', expectedRevision: 0, patch: { type: 'session.reset' } }, 'PATCH'), context)
  expect(response.status).toBe(status)
  expect(await response.json()).toMatchObject({ code })
  expect(mocks.commit).not.toHaveBeenCalled()
})
it('returns the authoritative committed snapshot for a retried mutation', async () => {
  const response = await PATCH(request({ mutationId: 'edit-1', expectedRevision: 0, patch: { type: 'session.reset' } }, 'PATCH'), context)
  expect(mocks.commit).toHaveBeenCalledWith({ sessionId, actorUserId: actor, mutationKey: 'edit-1', expectedRevision: 0, patch: { type: 'session.reset' } })
  expect(await response.json()).toEqual(expectedSnapshot)
})
it.each([
  { mutationId: '', expectedRevision: 0, patch: { type: 'session.reset' } },
  { mutationId: 'edit-1', expectedRevision: -1, patch: { type: 'session.reset' } },
  { mutationId: 'edit-1', expectedRevision: 0, patch: { type: 'unknown' } },
  { mutationId: 'edit-1', expectedRevision: 0, patch: { type: 'session.reset' }, workspaceId },
])('rejects invalid patch envelopes before committing', async body => {
  expect((await PATCH(request(body, 'PATCH'), context)).status).toBe(400)
  expect(mocks.commit).not.toHaveBeenCalled()
})
