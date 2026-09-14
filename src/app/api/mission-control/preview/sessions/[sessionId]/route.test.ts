import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createPreviewSessionState } from '@/lib/mission-control/preview/state'
import { PREVIEW_SEED_VERSION } from '@/lib/mission-control/preview/types'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), create: vi.fn(), resolve: vi.fn(), commit: vi.fn(), quota: vi.fn(),
  turn: vi.fn(), dispatch: vi.fn(), getRun: vi.fn(), lookup: vi.fn(), filters: {} as Record<string, unknown>,
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => ({
  from: () => { const query = { select: () => query, eq: (key: string, value: unknown) => { mocks.filters[key] = value; return query }, maybeSingle: mocks.lookup }; return query },
}) }))
vi.mock('@/lib/mission-control/preview/session-store', () => ({
  createPreviewSession: mocks.create, resolvePreviewSession: mocks.resolve, commitPreviewPatch: mocks.commit,
}))
vi.mock('@/lib/mission-control/preview/agent-task-store', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/mission-control/preview/agent-task-store')>(),
  createMissionControlPreviewTurn: mocks.turn, getMissionControlPreviewQuota: mocks.quota,
}))
vi.mock('@/lib/agent/durable/dispatcher', () => ({ dispatchAgentTask: mocks.dispatch }))
vi.mock('workflow/api', () => ({ getRun: mocks.getRun }))
vi.mock('@ai-sdk/workflow', () => ({ createModelCallToUIChunkTransform: () => new TransformStream({ flush(c) { c.enqueue({ type: 'finish' }) } }) }))

const actor = '10000000-0000-4000-8000-000000000001'
const sessionId = '20000000-0000-4000-8000-000000000001'
const workspaceId = '30000000-0000-4000-8000-000000000001'
const taskId = '40000000-0000-4000-8000-000000000001'
const conversationId = '50000000-0000-4000-8000-000000000001'
const clientRequestId = '60000000-0000-4000-8000-000000000001'
const quota = { limit: 10, used: 2, remaining: 8, resetAt: '2026-09-16T00:00:00.000Z' }
const snapshot = { id: sessionId, workspaceId, state: createPreviewSessionState(new Date('2026-09-15T08:00:00Z')), revision: 2, expiresAt: '2026-09-16T08:00:00.000Z' }
const context = { params: Promise.resolve({ sessionId, clientSlug: 'meranti-coffee', taskId }) }
const expectedSnapshot = { sessionId, seedVersion: PREVIEW_SEED_VERSION, state: snapshot.state, revision: 2, expiresAt: snapshot.expiresAt, quota, chatEnabled: true }
function request(body: unknown, method = 'POST') { return new Request('http://localhost/api', { method, body: JSON.stringify(body) }) }
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('MISSION_CONTROL_PREVIEW_CHAT_ENABLED', 'true'); mocks.filters = {}
  mocks.getUser.mockResolvedValue({ data: { user: { id: actor } } })
  mocks.create.mockResolvedValue(snapshot); mocks.resolve.mockResolvedValue(snapshot); mocks.quota.mockResolvedValue(quota)
  mocks.commit.mockResolvedValue({ snapshot, appliedPatch: { type: 'session.reset' }, created: false })
  mocks.turn.mockResolvedValue({ taskId, conversationId, messageId: clientRequestId, created: true, quota })
  mocks.dispatch.mockResolvedValue({ taskId, runId: 'private-run', started: true, won: true })
  mocks.lookup.mockResolvedValue({ data: { id: taskId, conversation_id: conversationId, external_run_id: 'private-run' }, error: null })
  mocks.getRun.mockReturnValue({ getReadable: () => Object.assign(new ReadableStream({ start(c) { c.enqueue({ type: 'text-delta', id: 'text', delta: 'hello' }); c.close() } }), { getTailIndex: async () => 0 }) })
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
