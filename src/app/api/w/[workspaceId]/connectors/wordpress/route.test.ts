/**
 * ENG-914 review (PR #1281) — an external viewer may see that a workspace has WordPress connected,
 * but never its login name or last error (which can carry server details). The owner sees both.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  getWordPressConnection: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  workspaceActorErrorResponse: () => new Response(null, { status: 403 }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: vi.fn(async () => null) }))
vi.mock('@/lib/social/wordpress/wordpress-client', () => ({ testWordPressConnection: vi.fn() }))
vi.mock('@/lib/social/wordpress/wordpress-connection-store', () => ({
  getWordPressConnection: mocks.getWordPressConnection,
  saveWordPressConnection: vi.fn(),
  updateWordPressConnectionConfig: vi.fn(),
  deleteWordPressConnection: vi.fn(),
}))

import { GET } from './route'

const connection = {
  id: 'c1', workspaceId: 'ws-1', siteUrl: 'https://client.example', username: 'client-admin',
  status: 'connected', config: {}, lastVerifiedAt: null, lastError: 'SSL error at 10.0.0.4', createdAt: '', updatedAt: '',
}

function call() {
  return GET(new NextRequest('http://localhost/api/w/ws-1/connectors/wordpress'), { params: Promise.resolve({ workspaceId: 'ws-1' }) })
}

describe('WordPress connector GET — what a viewer may see', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } })
    mocks.getWordPressConnection.mockResolvedValue(connection)
  })

  it('an external viewer sees the status and site, never the login name or the last error', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'viewer', client: {} })
    const body = await (await call()).json()
    expect(body.connection.siteUrl).toBe('https://client.example')
    expect(body.connection.status).toBe('connected')
    expect(body.connection.username).toBe('')
    expect(body.connection.lastError).toBeNull()
  })

  it('the owner sees the full connection', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'owner', client: {} })
    const body = await (await call()).json()
    expect(body.connection.username).toBe('client-admin')
    expect(body.connection.lastError).toBe('SSL error at 10.0.0.4')
  })
})
