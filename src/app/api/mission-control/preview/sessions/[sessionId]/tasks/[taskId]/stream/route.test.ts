import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createPreviewSessionState } from '@/lib/mission-control/preview/state'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(), resolve: vi.fn(), getRun: vi.fn(), lookup: vi.fn(), filters: {} as Record<string, unknown>,
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => ({
  from: () => { const query = { select: () => query, eq: (key: string, value: unknown) => { mocks.filters[key] = value; return query }, maybeSingle: mocks.lookup }; return query },
}) }))
vi.mock('@/lib/mission-control/preview/session-store', () => ({
  resolvePreviewSession: mocks.resolve,
}))
vi.mock('workflow/api', () => ({ getRun: mocks.getRun }))
vi.mock('@ai-sdk/workflow', () => ({ createModelCallToUIChunkTransform: () => new TransformStream({ flush(c) { c.enqueue({ type: 'finish' }) } }) }))

const actor = '10000000-0000-4000-8000-000000000001'
const sessionId = '20000000-0000-4000-8000-000000000001'
const workspaceId = '30000000-0000-4000-8000-000000000001'
const taskId = '40000000-0000-4000-8000-000000000001'
const conversationId = '50000000-0000-4000-8000-000000000001'
const clientRequestId = '60000000-0000-4000-8000-000000000001'
const snapshot = { id: sessionId, workspaceId, state: createPreviewSessionState(new Date('2026-09-15T08:00:00Z')), revision: 2, expiresAt: '2026-09-16T08:00:00.000Z' }
const context = { params: Promise.resolve({ sessionId, taskId }) }
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('MISSION_CONTROL_PREVIEW_CHAT_ENABLED', 'true'); mocks.filters = {}
  mocks.getUser.mockResolvedValue({ data: { user: { id: actor } } })
  mocks.resolve.mockResolvedValue(snapshot)
  mocks.lookup.mockResolvedValue({ data: { id: taskId, conversation_id: conversationId, external_run_id: 'private-run' }, error: null })
  mocks.getRun.mockReturnValue({ getReadable: () => Object.assign(new ReadableStream({ start(c) { c.enqueue({ type: 'text-delta', id: 'text', delta: 'hello' }); c.close() } }), { getTailIndex: async () => 0 }) })
})
afterEach(() => vi.unstubAllEnvs())

import { GET } from './route'
it('requires authentication before querying task or session', async () => {
  mocks.getUser.mockResolvedValue({ data: { user: null } })
  expect((await GET(new Request('http://localhost'), context)).status).toBe(401)
  expect(mocks.resolve).not.toHaveBeenCalled(); expect(mocks.lookup).not.toHaveBeenCalled()
})
it('binds resume lookup to task, exact actor, session, workspace and preview profile', async () => {
  const response = await GET(new Request('http://localhost?startIndex=-50'), context)
  expect(mocks.filters).toEqual({ id: taskId, triggered_by: actor, preview_session_id: sessionId, workspace_id: workspaceId, execution_profile: 'mission_control_preview' })
  expect(mocks.resolve).toHaveBeenCalledWith(sessionId, actor)
  expect(response.status).toBe(200)
  expect(response.headers.get('x-workflow-run-id')).toBe(taskId)
  expect(response.headers.get('x-a47-preview-remaining')).toBeNull()
  expect(response.headers.get('x-workflow-stream-tail-index')).toBe('49')
  expect(await response.text()).not.toContain(workspaceId)
})
it.each([
  ['normal workspace task', { execution_profile: 'workspace' }],
  ['another session', { preview_session_id: clientRequestId }],
  ['another actor', { triggered_by: clientRequestId }],
  ['another workspace', { workspace_id: clientRequestId }],
  ['another task', { id: clientRequestId }],
])('does not resume %s', async (_label, otherBinding) => {
  const stored = { id: taskId, triggered_by: actor, preview_session_id: sessionId, workspace_id: workspaceId, execution_profile: 'mission_control_preview', conversation_id: conversationId, external_run_id: 'private-run', ...otherBinding }
  mocks.lookup.mockImplementation(async () => ({
    data: Object.entries(mocks.filters).every(([key, value]) => stored[key as keyof typeof stored] === value) ? stored : null, error: null,
  }))
  expect((await GET(new Request('http://localhost'), context)).status).toBe(404)
  expect(mocks.getRun).not.toHaveBeenCalled()
})
it.each([
  ['Preview session is unavailable', 404],
  ['PREVIEW_SESSION_RESET_REQUIRED', 409],
])('rejects invalid sessions before task lookup: %s', async (error, status) => {
  mocks.resolve.mockRejectedValue(new Error(error))
  expect((await GET(new Request('http://localhost'), context)).status).toBe(status)
  expect(mocks.lookup).not.toHaveBeenCalled(); expect(mocks.getRun).not.toHaveBeenCalled()
})
it('disables resume when chat is disabled', async () => {
  vi.stubEnv('MISSION_CONTROL_PREVIEW_CHAT_ENABLED', 'false')
  expect((await GET(new Request('http://localhost'), context)).status).toBe(503)
  expect(mocks.lookup).not.toHaveBeenCalled(); expect(mocks.getRun).not.toHaveBeenCalled()
})
it('rejects an invalid cursor before opening the run', async () => {
  expect((await GET(new Request('http://localhost?startIndex=1.5'), context)).status).toBe(400)
  expect(mocks.getRun).not.toHaveBeenCalled()
})
it.each(['sessionId', 'taskId'])('rejects an invalid %s before task lookup', async key => {
  expect((await GET(new Request('http://localhost'), { params: Promise.resolve({ sessionId, taskId, [key]: 'invalid' }) })).status).toBe(400)
  expect(mocks.lookup).not.toHaveBeenCalled(); expect(mocks.getRun).not.toHaveBeenCalled()
})
it('returns a safe lookup failure without exposing database details', async () => {
  mocks.lookup.mockResolvedValue({ data: null, error: { message: workspaceId } })
  const response = await GET(new Request('http://localhost'), context)
  expect(response.status).toBe(500)
  expect(await response.text()).not.toContain(workspaceId)
  expect(mocks.getRun).not.toHaveBeenCalled()
})
it('returns 409 for a task whose workflow has not started', async () => {
  mocks.lookup.mockResolvedValue({ data: { id: taskId, conversation_id: conversationId, external_run_id: null }, error: null })
  expect((await GET(new Request('http://localhost'), context)).status).toBe(409)
  expect(mocks.getRun).not.toHaveBeenCalled()
})
it('serves a terminal task through the same finished durable stream', async () => {
  const response = await GET(new Request('http://localhost'), context)
  expect(await response.text()).toContain('"finishReason":"other"')
})
