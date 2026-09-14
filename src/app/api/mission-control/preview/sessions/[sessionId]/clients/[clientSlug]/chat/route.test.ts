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

import { POST } from './route'
import { PreviewDailyLimitError, PreviewTurnActiveError, PreviewSessionExpiredError } from '@/lib/mission-control/preview/agent-task-store'
const body = { clientRequestId, conversationId, message: '  Draft a coffee post  ' }
it('requires authentication before resolving any session', async () => {
  mocks.getUser.mockResolvedValue({ data: { user: null } })
  expect((await POST(request(body), context)).status).toBe(401)
  expect(mocks.resolve).not.toHaveBeenCalled()
  expect(mocks.turn).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled()
})
it('rejects malformed JSON before creating work', async () => {
  const response = await POST(new Request('http://localhost', { method: 'POST', body: '{' }), context)
  expect(response.status).toBe(400)
  expect(mocks.turn).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled()
})
it.each([
  ['Preview session is unavailable', 404, 'PREVIEW_SESSION_UNAVAILABLE'],
  ['PREVIEW_SESSION_RESET_REQUIRED', 409, 'PREVIEW_SESSION_RESET_REQUIRED'],
])('denies %s without creating or dispatching', async (error, status, code) => {
  mocks.resolve.mockRejectedValue(new Error(error))
  const response = await POST(request(body), context)
  expect(response.status).toBe(status); expect(await response.json()).toMatchObject({ code })
  expect(mocks.turn).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled()
})
it('rejects an unknown client before creating or dispatching', async () => {
  const response = await POST(request(body), { params: Promise.resolve({ sessionId, clientSlug: 'other-client' }) })
  expect(response.status).toBe(404)
  expect(mocks.turn).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled()
})
it.each(['false', '', 'TRUE'])('fails closed when the kill switch is %s', async enabled => {
  vi.stubEnv('MISSION_CONTROL_PREVIEW_CHAT_ENABLED', enabled)
  const response = await POST(request(body), context)
  expect(response.status).toBe(503)
  expect(await response.json()).toMatchObject({ code: 'PREVIEW_CHAT_DISABLED' })
  expect(mocks.turn).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled()
})
it.each([
  { ...body, clientRequestId: 'invalid' }, { ...body, conversationId: 'invalid' },
  { ...body, message: ' ' }, { ...body, message: 'x'.repeat(4001) },
  { ...body, attachments: [] }, { ...body, message: [{ type: 'file', url: 'data:image/png;base64,AAAA' }] },
  { ...body, message: 'data:image/png;base64,AAAA' },
  { ...body, workspaceId }, { ...body, actorUserId: actor },
  { ...body, seed: snapshot.state }, { ...body, executionProfile: 'workspace' },
  { message: 'missing request id' }, { ...body, messages: [{ role: 'user', parts: [{ type: 'file' }] }] },
])('rejects malformed or overprivileged input before creating or dispatching', async invalid => {
  expect((await POST(request(invalid), context)).status).toBe(400)
  expect(mocks.turn).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled()
})
it.each([true, false])('streams a server-bound durable turn (new=%s) with quota headers', async created => {
  mocks.turn.mockResolvedValue({ taskId, conversationId, messageId: clientRequestId, created, quota })
  const response = await POST(request(body), context)
  expect(response.status).toBe(200)
  expect(mocks.resolve).toHaveBeenCalledWith(sessionId, actor)
  expect(mocks.turn).toHaveBeenCalledWith({ sessionId, actorUserId: actor, workspaceId, clientSlug: 'meranti-coffee', clientRequestId, conversationId, instruction: 'Draft a coffee post' })
  expect(mocks.dispatch).toHaveBeenCalledWith(taskId)
  expect(response.headers.get('x-a47-agent-task-created')).toBe(String(created))
  expect(response.headers.get('x-workflow-run-id')).toBe(taskId)
  expect(response.headers.get('x-a47-conversation-id')).toBe(conversationId)
  expect(response.headers.get('x-a47-preview-limit')).toBe('10')
  expect(response.headers.get('x-a47-preview-remaining')).toBe('8')
  expect(response.headers.get('x-a47-preview-resets-at')).toBe(quota.resetAt)
  const wire = await response.text()
  expect(wire).toContain('"finishReason":"other"')
  expect(wire).not.toContain(workspaceId)
  expect(JSON.stringify(Object.fromEntries(response.headers))).not.toContain(workspaceId)
})
it.each([
  [new PreviewDailyLimitError(), 'PREVIEW_DAILY_LIMIT', 0],
  [new PreviewTurnActiveError(), 'PREVIEW_TURN_ACTIVE', 8],
])('returns stable 429 quota metadata for %s', async (error, code, remaining) => {
  mocks.turn.mockRejectedValue(error)
  mocks.quota.mockResolvedValue({ ...quota, used: 10 - Number(remaining), remaining })
  const response = await POST(request(body), context)
  expect(response.status).toBe(429)
  expect(await response.json()).toMatchObject({ code, quota: { remaining } })
  expect(response.headers.get('x-a47-preview-remaining')).toBe(String(remaining))
  expect(response.headers.get('x-a47-preview-resets-at')).toBe(quota.resetAt)
  expect(mocks.dispatch).not.toHaveBeenCalled()
})
it('denies a session expiring during atomic turn creation', async () => {
  mocks.turn.mockRejectedValue(new PreviewSessionExpiredError())
  const response = await POST(request(body), context)
  expect(response.status).toBe(404)
  expect(mocks.dispatch).not.toHaveBeenCalled()
})
it.each([
  [new PreviewDailyLimitError(), 'PREVIEW_DAILY_LIMIT', 0],
  [new PreviewTurnActiveError(), 'PREVIEW_TURN_ACTIVE', 8],
])('preserves the 429 contract if quota refresh fails after rejection', async (error, code, remaining) => {
  mocks.quota.mockResolvedValueOnce(quota).mockRejectedValue(new Error('quota refresh failed'))
  mocks.turn.mockRejectedValue(error)
  const response = await POST(request(body), context)
  expect(response.status).toBe(429)
  expect(await response.json()).toMatchObject({ code })
  expect(response.headers.get('x-a47-preview-limit')).toBe('10')
  expect(response.headers.get('x-a47-preview-remaining')).toBe(String(remaining))
  expect(response.headers.get('x-a47-preview-resets-at')).toBe(quota.resetAt)
})
it('returns a safe dispatch error without refunding or creating a replacement turn', async () => {
  mocks.dispatch.mockRejectedValue(new Error('private error ' + workspaceId))
  const response = await POST(request(body), context)
  expect(response.status).toBe(500)
  expect(await response.text()).not.toContain(workspaceId)
  expect(mocks.turn).toHaveBeenCalledTimes(1); expect(mocks.dispatch).toHaveBeenCalledTimes(1)
})
