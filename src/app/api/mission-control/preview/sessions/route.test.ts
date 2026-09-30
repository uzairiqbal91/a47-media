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
  getUser: vi.fn(), create: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }))
vi.mock('@/lib/mission-control/preview/session-store', () => ({
  createPreviewSession: mocks.create,
}))

const actor = '10000000-0000-4000-8000-000000000001'
const sessionId = '20000000-0000-4000-8000-000000000001'
const workspaceId = '30000000-0000-4000-8000-000000000001'
const snapshot = { id: sessionId, workspaceId, state: createPreviewSessionState(new Date('2026-09-15T08:00:00Z')), revision: 2, expiresAt: '2026-09-16T08:00:00.000Z' }
const expectedSnapshot = { sessionId, seedVersion: PREVIEW_SEED_VERSION, state: snapshot.state, revision: 2, expiresAt: snapshot.expiresAt, chatEnabled: true }
function request(body: unknown, method = 'POST') { return new Request('http://localhost/api', { method, body: JSON.stringify(body) }) }
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv('MISSION_CONTROL_PREVIEW_CHAT_ENABLED', 'true')
  mocks.getUser.mockResolvedValue({ data: { user: { id: actor } } })
  mocks.create.mockResolvedValue(snapshot)
})
afterEach(() => vi.unstubAllEnvs())

import { POST } from './route'
it('requires authentication before creating a session', async () => {
  mocks.getUser.mockResolvedValue({ data: { user: null } })
  expect((await POST(request({}))).status).toBe(401)
  expect(mocks.create).not.toHaveBeenCalled()
})
it('returns only the public snapshot from a freshly created session', async () => {
  const response = await POST(request({}))
  expect(await response.json()).toEqual(expectedSnapshot)
  expect(mocks.create).toHaveBeenCalledWith(actor)
  expect(response.headers.get('cache-control')).toBe('no-store')
})
it.each(['workspaceId', 'actorUserId', 'seed', 'executionProfile'])('rejects client supplied %s before provisioning', async key => {
  expect((await POST(request({ [key]: workspaceId }))).status).toBe(400)
  expect(mocks.create).not.toHaveBeenCalled()
})
it('reports the chat switch without preventing non-chat session creation', async () => {
  vi.stubEnv('MISSION_CONTROL_PREVIEW_CHAT_ENABLED', 'false')
  expect(await (await POST(request({}))).json()).toMatchObject({ chatEnabled: false })
})
it('does not disclose internal provisioning errors', async () => {
  mocks.create.mockRejectedValue(new Error(workspaceId))
  const response = await POST(request({}))
  expect(response.status).toBe(500)
  expect(await response.text()).not.toContain(workspaceId)
})
